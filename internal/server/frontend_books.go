package server

import (
	"bytes"
	"strings"
)

// Silo Books (web/src/pages/booksApp, docs/architecture/books-app.md) is an
// optional overlay: an installable ebook app under /read/. Its pages get the
// site's shell with the app's manifest, home-screen icon and name, and iOS's
// standalone-app tags, written into the HTML because Safari on iOS reads them
// before any script runs.

// booksAppPath is where the app lives (web/src/lib/books/app.ts).
const booksAppPath = "/read"

// isBooksAppPath reports whether path is one of the app's pages. The full
// site's reader is at /reader/, outside it.
func isBooksAppPath(path string) bool {
	return path == booksAppPath || strings.HasPrefix(path, booksAppPath+"/")
}

// booksAppShell returns the site's shell rendered for the app, cached until
// the site's shell changes (with the branding).
func (h *frontendHandler) booksAppShell(site *renderedShell, ok bool) (*renderedShell, bool) {
	if !ok {
		return site, ok
	}
	if cached := h.booksShell.Load(); cached != nil && cached.brandingKey == site.etag {
		return cached, true
	}
	body := booksAppHTML(site.body)
	rendered := &renderedShell{brandingKey: site.etag, body: body, etag: contentETag(body)}
	h.booksShell.Store(rendered)
	return rendered, true
}

func booksAppHTML(body []byte) []byte {
	body = bytes.Replace(body, []byte(`<link rel="manifest" href="/site.webmanifest" />`),
		[]byte(`<link rel="manifest" href="/books.webmanifest" />`), 1)
	body = bytes.Replace(body, []byte(`<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`),
		[]byte(`<link rel="apple-touch-icon" href="/books-app-icon-192.png" data-site-href="/apple-touch-icon.png" />`+
			`<meta name="apple-mobile-web-app-title" content="Silo Books" />`+
			// Full screen from the home screen, the page drawn under the status
			// bar (the app pads for it with the safe-area insets).
			`<meta name="apple-mobile-web-app-capable" content="yes" />`+
			`<meta name="mobile-web-app-capable" content="yes" />`+
			`<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />`), 1)
	return body
}
