# Web offline downloads

The web app can download a movie or an episode into the browser and play it
with no connection, the way the mobile apps do. It uses the managed download
flow in [downloads-api.md](../downloads-api.md) unchanged: the browser is one
more device (`X-Silo-Device-Id`, which the web client already sends), and the
server prepares, serves, revokes and accounts for its downloads exactly as for
a phone. No server change is involved.

## Where things live

- **Media, manifest, artwork, subtitles:** the origin private file system
  (OPFS), one directory per download under `silo-downloads/<download id>/`.
  OPFS is used because a film is several gigabytes: the file is written in
  ranges as it arrives and read back with `getFile()`, a disk-backed `File`,
  so it never has to fit in memory. IndexedDB would need the whole file as one
  value (or reassembling chunks into memory) to play it.
- **Writes** go through a dedicated worker (`lib/offlineVideo/opfs.worker.ts`):
  `createSyncAccessHandle()` is the write API Safari supports, and only in a
  worker. Each write waits for the one before it on the same file.
- **What is known about a download** (`entry.json`): state, bytes received,
  the stored manifest, the place watching stopped and whether the server has
  heard about it, and the profile that downloaded it. Only that profile sees,
  plays or removes it: the list, the player and removal all check it against
  the profile last chosen on the device. With none remembered (after signing
  out, or in "ask who is watching" mode) nothing is shown. `entry.json` is
  written to a copy first, so a crash mid-write never loses it.

## The engine (`lib/offlineVideo/engine.ts`)

It follows §9.1: create with `expected_revision: 0` and the device's caps,
wait while the entry is `preparing` (polling the list; the events channel is
not needed for a foreground app), fetch the manifest, the poster and the text
subtitles, report `downloading`, fetch the file with `Range` from the bytes
already stored, and report `completed` once the size matches
`integrity.expected_bytes`. A `prepared_file_expired` answer prepares it again
(§4.12); a new revision starts the copy over; a `failed` or `revoked` entry is
marked failed. A device that runs out of space drops the partial file.

A file the server prepares again may differ in bytes and size, so the copy
starts over whenever the entry goes back to `preparing` or the server cannot
serve the rest of the same file: a resume sends `If-Range` with the file's
ETag (or Last-Modified), and a `206` whose `Content-Range` does not start at
the stored bytes or names another total, or a `416`, restarts it from zero
with a fresh manifest. Only a `/prepare` that worked moves the copy on; one
refused for now (`429` at the download cap) waits its `Retry-After`, and
`404`, `409` or `501` mark it failed. A pass that brought no bytes waits
before the next.

A browser downloads only while the page is open (there is no background
transfer for a web page on iOS). The engine runs when the app starts with a
profile chosen, when it returns to the foreground, when the connection comes
back and when a download is started, and stops when nothing is left to do.
Interrupted transfers resume from the bytes really in the file. A failed pass
(a brief server error) waits and tries again. With several tabs open, one
engine runs (a Web Lock); the others leave the files alone.

Caps describe a plain `<video>` element: the progressive codec lists, MP4
only, SDR. The server therefore converts what the element can't play, and the
offline player needs no HLS, MSE or decode engine.

Watch positions recorded offline are sent with `POST /sync/progress` (§7.1)
the next time the engine runs online; an item the server refuses stays queued.
A `completed` report that doesn't arrive is sent again. The player writes a
position down only once the title has played, so opening and closing it
changes nothing. Removing a download deletes the local
files at once and the server entry when online (queued in `localStorage`).
Nothing written for a removed download afterwards is kept: the engine
re-reads each entry before working on it, writes for a removed id are
dropped, and only a download's first save creates its directory. A new
download that gets the same id back drops the deletion still queued for it.

## Opening with no connection

- `public/sw.js`, the existing push worker, also keeps the app's own files
  once something is downloaded: the page network-first with the kept copy as
  the fallback, hashed `/assets/*` cache-first, and the files the page reports
  loading (`{type: "keep"}` messages, sent at the first download and at each
  start afterwards so a new release is kept too). Before the first download it
  keeps nothing and passes every request through, and only a first download
  (`start: true`) turns keeping on. While keeping, a page that takes over 4 s
  or comes back with a server error opens the kept one. The keep list comes
  from the browser's resource timing, made long enough at start-up
  (`main.tsx`). Messages go to the app's own worker (scope `/`), never to
  Silo Books' worker. The API is never cached.
- `App.tsx` `OfflineGate`: with no connection (or a session that can't be
  restored) on a device that has downloads, the app shows
  `pages/downloaded/OfflineApp` instead of screens that need the server,
  without changing the address. Started that way, it switches at once and
  stays there until the server answers again (the session is restored again by
  itself, `useAuth`). Once the normal app has been shown, only a connection lost
  for 20 s switches it, never during streaming playback (`/watch/`). The
  player route `/downloaded/:id` sits outside the gate and outside sign-in, so
  playback is not interrupted when the connection drops or returns.

## Limits

- Only text subtitles (SRT, WebVTT) are kept; styled (ASS) and image (PGS)
  subtitles are left out offline.
- A multi-part title is downloaded as the version the server picks.
- Browsers may still clear storage under pressure;
  `navigator.storage.persist()` is requested and the page says when it was
  refused.
