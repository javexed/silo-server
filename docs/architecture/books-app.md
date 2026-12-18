# Silo Books

Silo Books is an optional overlay: the ebooks of a Silo server in an app of
their own under `/read/`, laid out as an iOS app (Silo's colours, Apple's
layout and motion), installable on a phone's home screen. Sign-in and
profile are Silo's. It leaves the full site's ebook reader as it is: it
only adds.

## Frame

- **Phone:** each page has a bar along the top (`BooksPage`) that is clear
  over the page's top and turns translucent once the page scrolls under it;
  the tabs' first pages (Home, Search, Library) have a large title that the
  bar's small title takes over from. Three tabs along the bottom, translucent,
  with room for the home indicator. A page opened from another slides in from
  the trailing edge and going back slides the one behind in (worked out from
  the router's history keys in `BooksAppShell`, CSS animations; no View
  Transitions, so iOS before 18 gets it too); a tab switch just appears. The
  profile picture opens a sheet with the profile, the library choice, Switch
  profile and Back to Silo.
- **Wide window:** a sidebar (Home, Search, Library, library choice, Back to
  Silo) and a header with the search box and the profile picture.

## Pages

- **Home** (`/read/`): the ebook library's own rows, as its page in the full
  site has them. The first book of Continue Reading is a Reading Now card
  (cover, progress, Continue reading); the rest are shelves of covers that
  run edge to edge and snap card by card. Continue Reading is read again on
  every visit, because the reader moves it.
- **Library** (`/read/library`): every book, ordered by title, author, newest
  or progress (a segmented control); the order is kept in the browser.
- **Search** (`/read/search`): authors (people search scoped to `ebook`) and
  titles (catalog query on the library).
- **Author** (`/read/authors/:id`) and **Book** (`/read/books/:id`): the book
  page has the cover centred on a phone, the Read / Continue reading / Read
  again button, the description, and rows of the series, more by the author
  and similar books.
- **Reader** (`/read/books/:id/read`): Silo Books' own reader
  (`pages/booksApp/reader/`), full screen, below.

## Reader

`pages/booksApp/reader/LocalBookReader.tsx` reads the book from a Blob (or a
stand-in for one, below), on the same engine and styles as the full site's reader
(`reader/FoliateBookReader.tsx`, whose helpers it uses and which it does
not change), and saves the same reading progress, so the place is the one
the full site's reader shows. An EPUB not on the device is read in HTTP byte
ranges (`lib/books/remoteBookFile.ts`, opened by `openRemoteBookFile` in
`lib/books/bookFile.ts`): the engine reads a book only through `size`,
`name`, `type` and `slice(…).arrayBuffer()`, so a stand-in that fetches the
64 KB blocks a slice covers lets it open once the zip's directory, the
package and the chapter shown have come, not the whole file. Reads that go
on in order are read ahead, up to 512 KB. Once the page is shown the rest of
the file comes in the background (`fill()`), behind anything the reader
asks for, and is kept in memory, so the book then reads with no connection
until it is closed (it is not kept: that is a download). Later ranges carry
`If-Range` with the first response's ETag. A server that answers the first
range with the whole file, and every other format (MOBI and FB2, which the
server may convert or which are one document), are fetched whole with their
progress shown ("Loading the book… 2.1 of 7.3 MB"). A chapter is still
shown only once every picture it uses has come, so a heavily illustrated
book opens slower than a plain one. A saved place the
engine opens on nothing it can place (a cover drawn as an SVG with no
height: no `relocate` follows and the page stays blank) is given up after a
few seconds for the saved percentage.

- A tap on the outer thirds turns the page (mirrored for a right-to-left
  book), a tap in the middle shows or hides the controls; swipes are the
  engine's own, with its sliding page turn (`animated` on the renderer,
  unless reduced motion is asked for). The engine draws each part of the book
  in a frame whose clicks do not reach the page, so the reader listens on the
  `foliate-view` element's own `load` and `relocate` events (they do not
  bubble) and adds its listeners to each frame's document; a press that
  moved more than 10px is a swipe, not a tap; links and selections are left
  alone.
- Controls: back, the book's title, Contents (a sheet with the table of
  contents), Themes & Settings (a sheet: text size, Original / Paper / Night,
  font, line spacing, margins, scroll instead of pages) and, along the
  bottom, a scrubber with the chapter and the minutes left in it (the
  engine's `time.section`). While they are hidden, a faint line at the foot
  of the page says where you are. Keyboard: arrows, Page Up/Down and space
  turn pages; screen readers get buttons for the same.
- Settings are kept in this browser (`silo-books-app-reader-settings`), apart
  from the full site's reader, which saves its own per book on the server.
- PDFs and comics open in the full site's reader (a button says so).
- The screen stays on while reading where the browser offers a wake lock
  (not over plain http).
- Text size reaches books that fix their body text in keywords or px/pt:
  `bookFontSizes.ts` rewrites those sizes to rem as each section loads.
- **Read aloud** (`readAloud.ts`, `useReadAloud.ts`): the headphones button
  reads the book with the browser's own voices (Web Speech), from the first
  sentence that begins on the page shown. foliate's `tts.js` gives each
  block as SSML with a mark before every sentence; each sentence is one
  utterance. The word being said is highlighted (CSS Custom Highlight API,
  in the book's frame) from the voice's `boundary` events: the n-th word
  said (`wordIndexAt`) is the n-th word of the sentence on the page
  (`wordRanges`). A voice that tells no words within 0.8 s of a sentence's
  start gets the sentence highlighted instead. The page turns to keep the
  word in view, mid-sentence too, on into the next chapter. The voices are
  the device's, so it reads offline. A small player has back and on a sentence, play/pause, speed and
  voice (the book's language; the most natural first, from the voice's URI
  or name: Apple's Premium, then Enhanced and other neural voices, then the
  compact ones, the old synthesized ones last; voices made for effect, such
  as Bubbles, are left out: `voicesFor`). With no voice chosen ("Best
  voice") the best one reads when it is Premium or Enhanced, else the
  device's default (`bestVoice`). Pausing stops the speech and playing
  again says the sentence over, which works alike in browsers that cannot
  pause speech. Speed and voice are kept in `silo-books-app-read-aloud`.
  iOS's silent switch silences the voices, and neither the page's audio
  session (`navigator.audioSession` "playback", tried) nor anything else a
  page can do changes that or tells where the switch is, so on an iPhone or
  iPad the first read shows "No sound? Turn off Silent mode." above the
  player for 6 s (`silo-books-app-silent-hint`, shown only for the
  device's voices). Device speech stops when a phone locks or leaves the
  app; Silo's voice does not.
- **Silo's voice** (`reader/serverVoice.ts`): when an administrator has set
  a read-aloud voice provider (AI Services: Kokoro, or any server with the
  OpenAI speech API, plus a fallback; `ai.read_aloud_*`), `GET
  /api/v2/ebooks/voices` lists the voices offered and the voice list shows
  them first ("Silo · British English"); with none chosen the server's
  default reads. Each sentence is sent to `POST
  /api/v2/ebooks/{content_id}/voice` (the profile must be able to open the
  book; the server keeps each sentence's audio, `internal/booksvoice`, up to
  2 GB) and comes back as AAC with each word's times. Sentences are asked for
  three ahead, one request at a time, across paragraphs: a paragraph's
  sentence ranges are copied when it is loaded, as foliate forgets them at
  the next. The audio plays in one `<audio>` element unlocked by a silent
  clip inside the tap, so it goes on with the screen locked and in Silent
  mode; the word is highlighted from the times (`placeWords` finds each said
  word in the text) and speed is the element's `playbackRate`. Media Session
  gives the lock screen the book, its cover and play, pause and sentence
  back and on. Offline, or when the voice fails, the device's voices read
  instead (from the page shown) until the connection is back; then Silo's
  voice takes over again, mid-listen too.

## Installing

`books.webmanifest` is scoped to `/read/`, with the slash: a scope matches by
prefix and the full site's reader is at `/reader/`. `/read` alone redirects to
`/read/`. The server writes the manifest, the touch icon, the
`apple-mobile-web-app-title` and iOS's standalone tags
(`apple-mobile-web-app-capable`, status bar `black-translucent`: the app pads
for it with the safe-area insets) into the HTML of the app's pages
(`internal/server/frontend_books.go`), because Safari on iOS reads them before
any script runs; the page swaps the manifest, icon and name in from script
when the app is reached from the site without a page load
(`lib/books/app.ts`). The installed app starts at `/read/?launch` and reopens
the page it was on. There is no install button: iOS never offers one, and
other browsers have their own.

## Offline

A book can be downloaded to the device and read with no connection.

- **Download** (book page, under Read; `offline/DownloadButton.tsx`, loaded
  apart so the page does not wait for the engine) keeps the book's file and
  cover in IndexedDB (`lib/books/offlineStore.ts`, database `silo-books`:
  `books`, `files`, `progress`, keyed `profileId:contentId`). Files are kept
  as bytes: WebKit can refuse Blobs there. It asks for persistent storage.
- **Downloaded** (`/read/downloads`, a row on the Library page when there
  are any) lists them, newest first, with a way to remove each. Below the
  list: the space they take and the space left (`navigator.storage
  .estimate()`), and, only when the browser has not agreed to keep them
  (`persisted()`, asked again there), that they may be removed when the
  device runs low on space (`useDownloadRoom` in `offline/downloads.ts`).
- A downloaded book opens from the device, online or not, in the same
  reader. The place reached is kept on the device at every page and sent to
  the server when it can be (the server keeps the newer save, by
  `updated_at`); unsent saves go at the app's start and on `online`
  (`offline/progressSync.ts`). It opens at the newer of the device's place
  and the server's.
- **Starting with no connection:** `public/books-sw.js`, scope `/read/`, is
  registered with the first download. It serves the app's page from its
  cache when the network fails, keeps `/assets/*` (hashed) as they load and
  the app's icons and fonts, and never touches the API. Files loaded before
  it took over are handed to it by the page (`lib/books/offlineApp.ts`, from
  the Performance API), on each start too, so a new release is kept; the
  first download also loads once what offline reading needs. With no
  network the session cannot be restored: `useAuth` keeps it and sets
  `sessionRestoreUnavailable`, and `BooksGate` (App.tsx) then shows
  `offline/BooksOffline.tsx` (the downloads and the reader) instead of the
  sign-in page. Downloads offline are the last profile's.
- **Losing the connection in use:** `BooksGate` follows `navigator.onLine`
  (`hooks/useOnline.ts`) and shows `BooksOffline` while it is false, the
  app again when it is back; a book open in the reader stays open through
  either change, and the view follows once it is closed. `BooksOffline`'s
  code is loaded when the gate first shows, so the switch needs nothing.
- Service workers need a secure page (HTTPS, or localhost), so the Download
  button only shows there.
- Download and Download with voice show only to an account that may download
  (`download_allowed`, as on the full site's ebook page); a book kept before
  that changed can still be removed. The server holds to it too: preparing a
  book's voice and handing over what is said refuse an account that may not
  download, or a server with downloads off (403); asking how far it is and
  letting it go still answer.
- **Download with voice** (under a downloaded book and on each row of the
  Downloaded list, when Silo has a voice and there is a connection;
  `offline/VoiceDownload.tsx`, `offline/voicePlan.ts`,
  `offline/voicePack.ts`): saying a book takes
  hours (about 1.4x real time on a GPU, 2x on Kokoro's CPU), more than a
  phone page is allowed to run, so the server does it. The app opens the
  book unseen and splits it as read-aloud does (foliate's `TTS` per section,
  then `ssmlToSpoken`: `offline/bookSentences.ts`), shows the listening time
  and a rough size (900 characters and 0.3 MB a minute), and sends the
  sentences to `POST /api/v2/ebooks/{content_id}/voice/prepare`. The server
  (`internal/booksvoice/prepare.go`) says them in the background, one book at
  a time in reading order, with one worker that stands aside while a reader
  is being answered (3 s after the last); the list and progress are kept in
  `read-aloud/prepare/` so a restart goes on, and that audio is not pruned
  until the app has it (`DELETE .../voice/prepare`) or 7 days pass without
  it being asked about. Which voice prepares is
  `ai.read_aloud_offline_voice` (Admin > AI, shown with a fallback voice):
  `primary_pause` (default: waits while the read-aloud voice is off),
  `primary_fallback` (the fallback fills in; a book can change voice
  partway) or `fallback`. A voice for downloads replaces that choice:
  `ai.read_aloud_prepare_provider_id` (Admin > AI, "Voice for downloads",
  job `read_aloud_prepare`) prepares every book, in
  `ai.read_aloud_prepare_voice` ("Download narrator"; empty: its first
  voice), whatever voice the reader asked for. It suits a voice too slow to
  read live (a GPU model such as Qwen3-TTS); preparing waits while it is
  off and no longer stands aside for readers, who use another server.
  While the app is open (every 30 s, on `online` and
  when shown) it collects what is said, 40 sentences a request, from `GET
  .../voice/prepared`, into `voicePacks` and `voiceClips` in `silo-books`;
  removing the book removes its voice. The reader plays a kept sentence's
  audio when it is in the voice chosen or the server cannot be reached
  (offline, the voice the book was downloaded with reads, words followed;
  audio from a narrator the server does not offer live, a voice for
  downloads, counts as the voice the book was downloaded in, so it plays
  online too);
  a sentence not kept hands over to the device's voices. With
  `ai.read_aloud_download_voice` on (Admin > AI, "Always download with
  voice", off by default; `with_downloads` on `GET /api/v2/ebooks/voices`),
  every download starts its voice too, with no estimate asked.

## What Silo Books adds outside its own files

Its own files are `web/src/pages/booksApp/`, `web/src/lib/books/`,
`internal/server/frontend_books.go` and the files under `web/public/` named
`books*` (`books-sw.js` among them). Removing Silo Books means deleting
those and:

- `web/src/App.tsx`: the lazy `BooksApp` and `BooksOffline` imports, the
  `/read/*` route and `BooksGate`. A device that downloaded books keeps the
  `/read/` service worker and the `silo-books` database until its site data
  is cleared.
- `internal/server/frontend.go`: the `booksShell` field and the three lines
  that call `booksAppShell`; its test in `frontend_test.go`.
- `web/src/utils/storage.ts`: the five `BOOKS_APP_*` keys.
- `internal/config`: `ai.read_aloud_offline_voice`, the provider's
  `Fallback` flag, and the voice for downloads (`ai.read_aloud_prepare_*`,
  the `read_aloud_prepare` job).
- Silo's voice: `internal/booksvoice/`, `internal/apiv2/ebook_voice.go` and its
  two lines in `document.go`, `router.go` (apiv2 and api); the voice
  provider pieces (`llm/voice.go`, the Kokoro type, the read-aloud jobs and
  admin tile) also serve any later voice feature.
- `web/src/locales/*.json` and `keys.ts`: the `web.books.app.*` strings (from
  the translations catalog).
