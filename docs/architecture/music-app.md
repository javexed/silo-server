# Silo Music

Silo Music is the music of a Silo server as an app of its own: the same web
client, sign-in and profile, in a frame that has nothing but music in it, at
`/listen`. A browser can install it beside Silo.

## The route

The app is one route, `/listen/*`, next to `/watch/:id` and `/admin/*` in
`web/src/App.tsx`: inside the sign-in and profile gates, outside the full
site's `Layout`. `pages/musicApp/MusicApp.tsx` holds its own routes:

| Path | Page |
|---|---|
| `/listen` | Home: quick picks, Jump back in, Radio for you, Not played in a while |
| `/listen/search` | Artists, albums and songs that match `q` |
| `/listen/library` | Playlists, Albums, Artists, Songs, Liked songs, Singles (`tab`, `sort`, `type`) |
| `/listen/radio` | Where a radio can start: top artists, genres, liked songs |
| `/listen/albums/:id` | The item page of a music album |
| `/listen/artists/:id`, `/listen/playlists/:id`, `/listen/liked` | The full site's pages |

The path is not `/music`. The full site already has `/music/artists/:id`,
`/music/playlists/:id` and `/music/liked` in its own frame, and a web app
manifest's scope is a path prefix: an app at `/music` would share its scope,
and three of its addresses, with pages of the full site. `/listen` has nothing
else under it.

The album, artist, playlist and Liked songs pages are the full site's
components. They build links to the full site's pages; a context
(`components/music/musicHref.ts`) resolves every such link, and the app
provides `toMusicAppHref` (`lib/music/app.ts`), which keeps them under
`/listen`. The player is drawn outside the pages' frame and provides the same
resolver while the address is in the app. The queue belongs to the one
`MusicPlaybackProvider` above both frames, so music plays on across "Open in
Silo Music" and "Back to Silo".

A third frame, for a television, is at `/listen/tv`: see the
[music television document](music-tv.md).

## Installing

`web/public/music.webmanifest` names the app (`id`, `scope` and `start_url`
under `/listen`, its own name and icons). `index.html` links the site's
manifest, `/site.webmanifest`, as before. The page links the app's manifest
instead while the app is up: `initMusicAppInstall` (`lib/music/installPrompt.ts`)
does it before the first render when the page was loaded under `/listen`, and
the app's shell does it for as long as it is mounted and puts the site's back
when it is left. The `apple-touch-icon` link is swapped with it, since iOS
takes a home-screen icon from that link before a manifest's icons. Nothing on
the server changes what `index.html` says.

A browser treats the two as two apps, since their ids differ. The site's scope
(`/`) contains the app's; Chromium takes a page to belong to the installed app
with the longest scope that matches it, so an installed Silo Music has the
`/listen` pages and an installed Silo the rest.

The Install button shows when the browser offers installation
(`beforeinstallprompt`) for the app's manifest. An offer is kept with the
manifest the page linked when it was made, and dropped when the page links the
other one, so the button never installs the full site.

The app adds no service worker and caches nothing. Silo's one service worker
(`web/public/sw.js`) shows push notifications, has no fetch handler, and is
registered only when a profile turns notifications on; its scope covers
`/listen` as it covers every page, and nothing about it changed. Installation
does not need a service worker in current Chromium. There is no offline
playback: streams are short-lived sessions, and the shell's assets are
content-hashed files behind the sign-in.

The manifest is a static file, so a server with its own branding still
installs the app as "Silo Music" with Silo's music icon.

## What the app keeps in the browser

All of it is in `localStorage`, none of it on the server:

- the queue and the place in its track, per profile (`silo-music-queue`,
  `silo-music-queue-position`): saved as the queue changes, every five seconds
  of playing, at a pause and at `pagehide`. Up to 500 tracks around the one
  playing, without cover URLs, which are signed for hours;
- the page the app was on (`silo-music-app-route`);
- the music library the app shows, on a server with several
  (`silo-music-app-library`), and grid or list (`silo-music-app-library-view`).

When the app's shell mounts and nothing is queued, it brings the profile's
queue back: it reads the tracks again by id (`listMusicTracks` with
`track_ids`) for their current files and covers, drops the ones that are gone,
and stands at the kept place without starting a playback session until Play.
Closing the player forgets the queue. Signing out, or another account
signing in over this one, forgets every profile's kept queue and place: the
queues are kept by profile, and the next account in this browser is not to
find them.

The manifest's `start_url` is `/listen?launch`; that parameter takes the
installed app back to the page it was on. The plain address opens the home.

## Keys

In the app, on every page and not while typing: Space plays and pauses, ← and
→ seek ten seconds, Shift+← and Shift+→ change track, `L` likes the track
playing, `/` goes to the search box. The player's other keys are as in the
full site (`pages/music/player/useMusicKeyboardShortcuts.ts`).

## What the app reads

Everything is the v2 catalog API the full site's music pages use. The app's
library, search and radio pages added, under the `music_browse` capability:
`sort=title`, `release_type` and `q` on `listMusicAlbums`; `similar` on
`listMusicArtists`; `listMusicGenres`; `track_ids` on `listMusicTracks`; and
`seed.genre` on `queryMusicRadio`. See the [catalog API](../catalog-api.md).

## Interface strings

The strings the music work added (most under `web.music.`, some under
`web.admin.`, `web.home.` and `home.`) are written into
`web/src/locales/en.json`, `en-XA.json`, `ar-XB.json` and `keys.ts` by hand,
which [i18n.md](i18n.md) says never to do: those files are generated from
`Silo-Server/silo-translations`. Before the music work is offered upstream, or
before any sync of the translations, the keys have to land in that
catalog's `catalog/en.arb` and the files be synced again
(`scripts/sync-translations`); a sync before then removes them.
