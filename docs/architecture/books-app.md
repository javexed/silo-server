# Silo Books

Silo Books is the ebooks of a Silo server in a frame of its own under `/read/`:
a sidebar on a wide window (Home, Search, Library, Install, Back to Silo),
three tabs under the page on a phone, and nothing else of the site. Sign-in
and profile are Silo's. It sits beside Silo Music (`music-app.md`) and is
built the same way.

## Pages

- **Home** (`/read/`): the ebook library's own rows, as its Recommended page
  in the full site has them (Continue Reading, Recently Added and whatever an
  administrator or the profile put there), as shelves of covers. The Continue
  Reading row is read again on every visit, because the reader moves it.
- **Library** (`/read/library`): every book, by title, author, date added or
  progress; the order is kept in the browser.
- **Search** (`/read/search`): authors (people search scoped to `ebook`) and
  titles (catalog query on the library).
- **Author** (`/read/authors/:id`): the books of the library a person is
  credited on.
- **Book** (`/read/books/:id`): cover, title, authors, series, the Read,
  Continue reading or Read again button, description, and rows of the series,
  more by the author and similar books.
- **Reader** (`/read/books/:id/read`): the full site's reader, without the
  app's frame. Its back link returns to the book's page in the app.

With several ebook libraries the sidebar offers a choice; the last one chosen
is kept in the browser.

## Installing

`books.webmanifest` is scoped to `/read/`, with the slash: a scope matches by
prefix and the full site's reader is at `/reader/`. `/read` alone redirects to
`/read/`. The server links the manifest, the touch icon and the
`apple-mobile-web-app-title` in the HTML of the app's pages
(`internal/server/frontend.go`, `installableApps`), and the page swaps them in
from script while the app is up (`web/src/lib/installableApp.ts`), as for
Silo Music. The installed app starts at `/read/?launch` and reopens the page
it was on.

No service worker is added and nothing is cached: reading needs the server.
Offline reading is a later step.
