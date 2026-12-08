package visualizerpacks

import (
	"bytes"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"regexp"
	"strings"
)

// FrameContentSecurityPolicy goes out with every pack document, and is what
// makes a pack safe to show: see "Security" in the design document.
//
//   - sandbox allow-scripts: the document runs scripts in an origin of its
//     own that is no site's, so it has no cookies, no storage and no way to
//     the page that frames it but messages; and it is so however it was
//     opened, in the television's frame or by its address.
//   - default-src 'none', connect-src 'none': it loads nothing and reaches
//     nobody by fetch, XMLHttpRequest, WebSocket, EventSource or beacon.
//     What a pack is made of is in the document. (No browser has the
//     webrtc directive yet, and Chromium complains of it on every load: a
//     peer connection's own traffic is the gap the design document names.)
//   - script-src and style-src 'unsafe-inline': the pack's scripts and styles
//     are inline in the document, which is the only way they are served.
//     'unsafe-eval' and 'wasm-unsafe-eval' let a pack compile code as it
//     runs (a shader language of its own, presets); inside this sandbox that
//     reaches nothing the pack's own scripts do not.
//   - img, media and font from data: and blob: only: files of the pack.
//   - worker-src blob:: a worker made of the pack's own text.
//   - frame-ancestors 'self': only this server's pages frame it.
const FrameContentSecurityPolicy = "sandbox allow-scripts; " +
	"default-src 'none'; " +
	"script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; " +
	"style-src 'unsafe-inline'; " +
	"img-src data: blob:; " +
	"media-src data: blob:; " +
	"font-src data:; " +
	"connect-src 'none'; " +
	"worker-src blob:; " +
	"child-src blob:; " +
	"frame-src 'none'; " +
	"object-src 'none'; " +
	"base-uri 'none'; " +
	"form-action 'none'; " +
	"frame-ancestors 'self'"

// HelperName is the protocol helper's file name. A pack that names it in a
// script element without having the file gets this server's copy.
const HelperName = "silo-vis.js"

//go:embed sdk/silo-vis.js
var helperSource []byte

// HelperSource is the protocol helper that ships with this server.
func HelperSource() []byte { return bytes.Clone(helperSource) }

// The elements a document is built from. They are matched letter by letter,
// in either case, and with the ASCII space characters only, so that the
// preview tool (sdk/assemble.mjs) matches the very same text.
const (
	space      = `[ \t\r\n\f]`
	attributes = `((?:` + space + `[^>]*)?)`
)

var (
	scriptElement = regexp.MustCompile(`<[sS][cC][rR][iI][pP][tT]` + attributes + `>` + space + `*</[sS][cC][rR][iI][pP][tT]` + space + `*>`)
	linkElement   = regexp.MustCompile(`<[lL][iI][nN][kK]` + attributes + `>`)
	headElement   = regexp.MustCompile(`<[hH][eE][aA][dD]` + attributes + `>`)
	srcAttribute  = regexp.MustCompile(space + `[sS][rR][cC]` + space + `*=` + space + `*(?:"([^"]*)"|'([^']*)')`)
	hrefAttribute = regexp.MustCompile(space + `[hH][rR][eE][fF]` + space + `*=` + space + `*(?:"([^"]*)"|'([^']*)')`)
	relStylesheet = regexp.MustCompile(space + `[rR][eE][lL]` + space + `*=` + space + `*(?:"[sS][tT][yY][lL][eE][sS][hH][eE][eE][tT]"|'[sS][tT][yY][lL][eE][sS][hH][eE][eE][tT]')`)
	closingScript = regexp.MustCompile(`</([sS][cC][rR][iI][pP][tT])`)
	closingStyle  = regexp.MustCompile(`</([sS][tT][yY][lL][eE])`)
)

// documentFile is one file of the pack as the document carries it for the
// pack's own code: text as it is, anything else in base64.
type documentFile struct {
	Path   string `json:"path"`
	Type   string `json:"type"`
	Text   string `json:"text,omitempty"`
	Base64 string `json:"base64,omitempty"`
}

// FilesElementID is the id of the element that carries a pack's files.
const FilesElementID = "silo-vis-files"

// MaxDocumentBytes is the largest document a pack may build to. A pack's
// files unpack to at most MaxUnpackedBytes, and carried in the data element
// they grow: base64 by a third, and text by up to six times, since every <,
// > and & is written as six bytes. A pack whose document would be larger is
// refused when it is uploaded, and never built again past it.
const MaxDocumentBytes = 24 << 20

func quoted(match []string) string {
	if match[1] != "" {
		return match[1]
	}
	return match[2]
}

// Document builds the one HTML document a pack is served as: its entry page
// with every script and stylesheet it names set into it, and its other files
// carried in a data element for the helper to hand out. A pack is served in
// no other way, and so never as a script, a stylesheet or a file of its own.
//
// The rules are few on purpose. A script element with a src is replaced by
// the file's text when it is written as an empty element with its end tag;
// a link element with rel="stylesheet" and an href becomes a style element.
// Both must name a file of the pack by its path, or silo-vis.js. The data
// element goes right after the opening head tag, which the entry must have.
func (p *Pack) Document() ([]byte, error) {
	entry, _ := p.file(p.Manifest.Entry)
	html := string(entry)
	inlined := map[string]bool{p.Manifest.Entry: true}
	var failure error
	fail := func(err error) string {
		if failure == nil {
			failure = err
		}
		return ""
	}

	html = scriptElement.ReplaceAllStringFunc(html, func(element string) string {
		attrs := scriptElement.FindStringSubmatch(element)[1]
		src := srcAttribute.FindStringSubmatch(attrs)
		if src == nil {
			return element
		}
		name := quoted(src)
		content, ok := p.file(name)
		if !ok && name == HelperName {
			content, ok = helperSource, true
		}
		if !ok {
			return fail(invalid(p.Manifest.Entry, "names the script %q, which is not a file of the pack", name))
		}
		if !strings.HasSuffix(name, ".js") {
			return fail(invalid(p.Manifest.Entry, "names %q as a script, which is not a .js file", name))
		}
		inlined[name] = true
		text := closingScript.ReplaceAllString(string(content), `<\/$1`)
		text = strings.ReplaceAll(text, "<!--", `<\!--`)
		return "<script" + srcAttribute.ReplaceAllLiteralString(attrs, "") + ">\n" + text + "\n</script>"
	})
	html = linkElement.ReplaceAllStringFunc(html, func(element string) string {
		attrs := linkElement.FindStringSubmatch(element)[1]
		if !relStylesheet.MatchString(attrs) {
			return element
		}
		href := hrefAttribute.FindStringSubmatch(attrs)
		if href == nil {
			return fail(invalid(p.Manifest.Entry, "has a stylesheet link without an href"))
		}
		name := quoted(href)
		content, ok := p.file(name)
		if !ok {
			return fail(invalid(p.Manifest.Entry, "names the stylesheet %q, which is not a file of the pack", name))
		}
		if !strings.HasSuffix(name, ".css") {
			return fail(invalid(p.Manifest.Entry, "names %q as a stylesheet, which is not a .css file", name))
		}
		inlined[name] = true
		return "<style>\n" + closingStyle.ReplaceAllString(string(content), `<\/$1`) + "\n</style>"
	})
	if failure != nil {
		return nil, failure
	}

	carried := []documentFile{}
	for _, file := range p.Files {
		if inlined[file.Path] {
			continue
		}
		kind, _ := typeOf(file.Path)
		out := documentFile{Path: file.Path, Type: kind.media}
		if kind.text {
			out.Text = string(file.Data)
		} else {
			out.Base64 = base64.StdEncoding.EncodeToString(file.Data)
		}
		carried = append(carried, out)
	}
	// encoding/json writes <, > and & as \u003c, \u003e and \u0026, and
	// the two line separators as \u2028 and \u2029: nothing in the files can
	// end the element or start another. Strings only: it cannot fail.
	data, _ := json.Marshal(carried)
	head := headElement.FindStringIndex(html)
	if head == nil {
		return nil, invalid(p.Manifest.Entry, "has no <head> element")
	}

	var out bytes.Buffer
	out.Grow(len(html) + len(data) + 80)
	out.WriteString(html[:head[1]])
	out.WriteString("\n<script type=\"application/json\" id=\"" + FilesElementID + "\">")
	out.Write(data)
	out.WriteString("</script>")
	out.WriteString(html[head[1]:])
	if out.Len() > MaxDocumentBytes {
		return nil, invalid("archive", "builds to a document of %d bytes, more than %d: a file's text is carried with each <, > and & as six bytes", out.Len(), MaxDocumentBytes)
	}
	return out.Bytes(), nil
}
