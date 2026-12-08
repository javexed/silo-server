package visualizerpacks

import (
	"archive/zip"
	"bytes"
	"errors"
	"flag"
	"io/fs"
	"os"
	"strings"
	"testing"

	nethtml "golang.org/x/net/html"
)

var updateGolden = flag.Bool("update-visualizer-pack-golden", false, "rewrite sdk/testdata/*.frame.html from what Document builds")

// zipOf builds a zip of the files given, in the order given.
func zipOf(t *testing.T, files ...[2]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for _, file := range files {
		entry, err := writer.Create(file[0])
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(file[1])); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// namedByAddress lists what a document would have a browser fetch: the src
// of its scripts, images and frames, and the href of its stylesheets.
func namedByAddress(t *testing.T, document []byte) []string {
	t.Helper()
	root, err := nethtml.Parse(bytes.NewReader(document))
	if err != nil {
		t.Fatal(err)
	}
	var named []string
	var walk func(*nethtml.Node)
	walk = func(node *nethtml.Node) {
		if node.Type == nethtml.ElementNode {
			stylesheet := false
			for _, attr := range node.Attr {
				stylesheet = stylesheet || (attr.Key == "rel" && strings.EqualFold(attr.Val, "stylesheet"))
			}
			for _, attr := range node.Attr {
				if attr.Key == "src" || (attr.Key == "href" && node.Data == "link" && stylesheet) {
					named = append(named, node.Data+" "+attr.Val)
				}
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(root)
	return named
}

const testManifest = `{"format":"silo-vis/1","id":"test-pack","name":"Test pack","version":"1.2.3","author":"A tester","license":"MIT","needs":["2d"]}`
const testEntry = `<!doctype html><html><head><title>t</title><script src="silo-vis.js"></script></head><body><script src="main.js"></script></body></html>`

func validFiles() [][2]string {
	return [][2]string{{"manifest.json", testManifest}, {"index.html", testEntry}, {"main.js", "SiloVis.ready();"}}
}

func TestReadArchiveReadsAPack(t *testing.T) {
	pack, err := ReadArchive(zipOf(t, append(validFiles(), [2]string{"shaders/a.frag", "void main(){}"})...))
	if err != nil {
		t.Fatal(err)
	}
	m := pack.Manifest
	if m.ID != "test-pack" || m.Entry != "index.html" || m.Tier != TierLight || m.FrameRate != 60 || m.QualityLevels != 1 {
		t.Fatalf("manifest = %+v, want the defaults filled in", m)
	}
	if len(pack.Files) != 3 || pack.Files[0].Path != "index.html" || pack.Files[2].Path != "shaders/a.frag" {
		t.Fatalf("files = %+v, want the three files without the manifest, by path", pack.Files)
	}
}

func TestReadArchiveRefuses(t *testing.T) {
	with := func(extra ...[2]string) []byte { return zipOf(t, append(validFiles(), extra...)...) }
	without := func(name string) []byte {
		var kept [][2]string
		for _, file := range validFiles() {
			if file[0] != name {
				kept = append(kept, file)
			}
		}
		return zipOf(t, kept...)
	}
	manifest := func(body string) []byte {
		return zipOf(t, [2]string{"manifest.json", body}, [2]string{"index.html", testEntry}, [2]string{"main.js", ""})
	}
	// A zip whose one small entry unpacks to more than a pack may be.
	bomb := zipOf(t, append(validFiles(), [2]string{"big.txt", strings.Repeat("a", MaxUnpackedBytes+1)})...)
	if len(bomb) > MaxArchiveBytes {
		t.Fatalf("the bomb is %d bytes, too large to test the unpacked limit", len(bomb))
	}
	many := validFiles()
	for i := range MaxFiles {
		many = append(many, [2]string{"f" + strings.Repeat("x", i%7) + string(rune('a'+i%26)) + strings.Repeat("y", i/26) + ".txt", ""})
	}

	for _, tc := range []struct {
		name  string
		data  []byte
		field string
	}{
		{"not a zip", []byte("not a zip"), "archive"},
		{"zip slip", with([2]string{"../evil.js", "x"}), "../evil.js"},
		{"zip slip in the middle", with([2]string{"a/../../evil.js", "x"}), "a/../../evil.js"},
		{"absolute path", with([2]string{"/etc/passwd.txt", "x"}), "/etc/passwd.txt"},
		{"backslash path", with([2]string{`..\evil.js`, "x"}), `..\evil.js`},
		{"drive letter", with([2]string{"c:evil.js", "x"}), "c:evil.js"},
		{"hidden file", with([2]string{".htaccess.txt", "x"}), ".htaccess.txt"},
		{"disallowed type", with([2]string{"tool.exe", "MZ"}), "tool.exe"},
		{"svg", with([2]string{"logo.svg", "<svg/>"}), "logo.svg"},
		{"wasm", with([2]string{"code.wasm", "\x00asm"}), "code.wasm"},
		{"no extension", with([2]string{"Makefile", "x"}), "Makefile"},
		{"twice", with([2]string{"MAIN.JS", "x"}), "MAIN.JS"},
		{"text that is not UTF-8", with([2]string{"bad.txt", "\xff\xfe"}), "bad.txt"},
		{"unpacks too large", bomb, "archive"},
		{"too many files", zipOf(t, many...), "archive"},
		{"missing manifest", without("manifest.json"), "manifest.json"},
		{"manifest in a folder", zipOf(t, [2]string{"pack/manifest.json", testManifest}, [2]string{"pack/index.html", testEntry}, [2]string{"pack/main.js", ""}), "manifest.json"},
		{"missing entry", without("index.html"), "manifest.entry"},
		{"missing script", without("main.js"), "index.html"},
		{"manifest not JSON", manifest("{"), "manifest"},
		{"unknown manifest field", manifest(strings.Replace(testManifest, `"needs"`, `"permissions":["network"],"needs"`, 1)), "manifest"},
		{"other format", manifest(strings.Replace(testManifest, "silo-vis/1", "silo-vis/2", 1)), "manifest.format"},
		{"bad id", manifest(strings.Replace(testManifest, "test-pack", "Test_Pack", 1)), "manifest.id"},
		{"bad version", manifest(strings.Replace(testManifest, "1.2.3", "v1", 1)), "manifest.version"},
		{"no license", manifest(strings.Replace(testManifest, `"license":"MIT",`, ``, 1)), "manifest.license"},
		{"no needs", manifest(strings.Replace(testManifest, `["2d"]`, `[]`, 1)), "manifest.needs"},
		{"unknown need", manifest(strings.Replace(testManifest, `["2d"]`, `["network"]`, 1)), "manifest.needs"},
		{"entry in a folder", manifest(strings.Replace(testManifest, `"needs"`, `"entry":"a/index.html","needs"`, 1)), "manifest.entry"},
		{"entry that climbs", manifest(strings.Replace(testManifest, `"needs"`, `"entry":"../index.html","needs"`, 1)), "manifest.entry"},
		{"bad tier", manifest(strings.Replace(testManifest, `"needs"`, `"tier":"ultra","needs"`, 1)), "manifest.tier"},
		{"bad setting", manifest(strings.Replace(testManifest, `"needs"`, `"settings":[{"key":"speed","type":"number","label":"Speed","default":5,"min":0,"max":1}],"needs"`, 1)), "manifest.settings[0].default"},
	} {
		_, err := ReadArchive(tc.data)
		invalid, ok := AsInvalid(err)
		if !ok || invalid.Field != tc.field {
			t.Errorf("%s: err = %v, want an InvalidError at %q", tc.name, err, tc.field)
		}
	}
	if _, err := ReadArchive(make([]byte, MaxArchiveBytes+1)); !errors.Is(err, ErrArchiveTooLarge) {
		t.Errorf("oversize zip: err = %v, want ErrArchiveTooLarge", err)
	}
}

func TestReadArchiveRefusesASymlink(t *testing.T) {
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for _, file := range validFiles() {
		entry, _ := writer.Create(file[0])
		_, _ = entry.Write([]byte(file[1]))
	}
	header := &zip.FileHeader{Name: "link.txt"}
	header.SetMode(fs.ModeSymlink | 0o777)
	entry, err := writer.CreateHeader(header)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = entry.Write([]byte("/etc/passwd"))
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadArchive(buf.Bytes()); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("err = %v, want the symlink refused", err)
	}
}

// What a file of a pack says cannot end the element it is set into, nor
// start one of its own.
func TestDocumentKeepsFilesInTheirElements(t *testing.T) {
	entry := `<!DOCTYPE html><html><HEAD lang="en"><link rel="stylesheet" href="a.css"><link rel="icon" href="x.png"></HEAD><body>` +
		`<script>inline();</script><SCRIPT defer SRC='main.js' data-x="1"></SCRIPT ><script src="silo-vis.js"></script></body></html>`
	pack, err := ReadArchive(zipOf(t,
		[2]string{"manifest.json", testManifest},
		[2]string{"index.html", entry},
		[2]string{"main.js", `var s = "</script><script>alert(1)</script>"; var c = "<!-- x"; var S = "</SCRIPT>";`},
		[2]string{"a.css", `body::after { content: "</style><script>alert(2)</script>"; }`},
		[2]string{"notes.txt", "</script><script>alert(3)</script> & \u2028 <!--"},
		[2]string{"dot.png", "\x89PNG\x00\x01"},
	))
	if err != nil {
		t.Fatal(err)
	}
	document, err := pack.Document()
	if err != nil {
		t.Fatal(err)
	}
	html := string(document)
	for _, want := range []string{
		`<HEAD lang="en">` + "\n" + `<script type="application/json" id="silo-vis-files">[{"path":"dot.png","type":"image/png","base64":"iVBORwAB"},{"path":"notes.txt","type":"text/plain","text":"\u003c/script\u003e\u003cscript\u003ealert(3)\u003c/script\u003e \u0026 \u2028 \u003c!--"}]</script>`,
		`<script defer data-x="1">` + "\n" + `var s = "<\/script><script>alert(1)<\/script>"; var c = "<\!-- x"; var S = "<\/SCRIPT>";` + "\n</script>",
		"<style>\n" + `body::after { content: "<\/style><script>alert(2)</script>"; }` + "\n</style>",
		`<link rel="icon" href="x.png">`,
		"<script>inline();</script>",
		"window.SiloVis = {",
	} {
		if !strings.Contains(html, want) {
			t.Errorf("the document lacks %q:\n%s", want, html[:min(len(html), 1500)])
		}
	}
	if named := namedByAddress(t, document); len(named) != 0 {
		t.Errorf("the document still loads %v by address", named)
	}
	// Parsed as a browser parses it, the document has the four scripts and
	// the one style that were written, each with its whole text, and nothing
	// the files' text tried to add.
	root, err := nethtml.Parse(bytes.NewReader(document))
	if err != nil {
		t.Fatal(err)
	}
	var scripts, styles []string
	var walk func(*nethtml.Node)
	walk = func(node *nethtml.Node) {
		if node.Type == nethtml.ElementNode && (node.Data == "script" || node.Data == "style") {
			text := ""
			if node.FirstChild != nil {
				text = node.FirstChild.Data
			}
			if node.Data == "script" {
				scripts = append(scripts, text)
			} else {
				styles = append(styles, text)
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(root)
	if len(scripts) != 4 || len(styles) != 1 {
		t.Fatalf("the document parses to %d scripts and %d styles, want 4 and 1", len(scripts), len(styles))
	}
	if !strings.HasPrefix(scripts[0], `[{"path":"dot.png"`) || scripts[1] != "inline();" ||
		!strings.Contains(scripts[2], `var S = "<\/SCRIPT>";`) || !strings.Contains(scripts[3], "window.SiloVis = {") {
		t.Errorf("the scripts are not the four that were written: %q", scripts[:3])
	}
	if !strings.Contains(styles[0], "alert(2)") {
		t.Errorf("the style lost its text: %q", styles[0])
	}
}

// A file's text is carried with each <, > and & as six bytes, so a pack of
// a few megabytes can build to a document far larger than its files: it is
// refused when it is read, which is when it is uploaded.
func TestReadArchiveRefusesADocumentTooLarge(t *testing.T) {
	angles := strings.Repeat("<", MaxDocumentBytes/6+1)
	_, err := ReadArchive(zipOf(t, append(validFiles(), [2]string{"notes.txt", angles})...))
	if invalid, ok := AsInvalid(err); !ok || invalid.Field != "archive" || !strings.Contains(invalid.Detail, "document") {
		t.Fatalf("err = %v, want the pack refused for the size of its document", err)
	}
	if _, err := ReadArchive(zipOf(t, append(validFiles(), [2]string{"notes.txt", angles[:len(angles)/2]})...)); err != nil {
		t.Fatalf("a pack whose document fits: %v", err)
	}
}

// Built documents are kept up to a budget of bytes, and the one used longest
// ago goes first.
func TestDocumentCacheKeepsTheRecentlyUsedWithinItsBudget(t *testing.T) {
	doc := func(n int) Built { return Built{Document: make([]byte, n)} }
	cache := documentCache{budget: 100}
	cache.put("a", doc(40))
	cache.put("b", doc(40))
	if _, ok := cache.get("a"); !ok {
		t.Fatal("a was not kept")
	}
	cache.put("c", doc(40)) // b was used longest ago
	if _, ok := cache.get("b"); ok {
		t.Fatal("b was kept past the budget")
	}
	for _, sum := range []string{"a", "c"} {
		if _, ok := cache.get(sum); !ok {
			t.Fatalf("%s was dropped", sum)
		}
	}
	cache.put("huge", doc(101))
	if _, ok := cache.get("huge"); ok || cache.bytes != 80 {
		t.Fatalf("a document over the budget was kept, or cost the others: %d bytes kept", cache.bytes)
	}
	cache.forget("a")
	if _, ok := cache.get("a"); ok || cache.bytes != 40 {
		t.Fatalf("forget left %d bytes", cache.bytes)
	}
}

func TestDocumentNeedsAHead(t *testing.T) {
	_, err := ReadArchive(zipOf(t, [2]string{"manifest.json", testManifest}, [2]string{"index.html", `<body><script src="main.js"></script></body>`}, [2]string{"main.js", ""}))
	if invalid, ok := AsInvalid(err); !ok || invalid.Field != "index.html" {
		t.Fatalf("err = %v, want the entry refused for its missing head", err)
	}
}

func TestBuiltins(t *testing.T) {
	packs := Builtins()
	ids := []string{}
	for _, pack := range packs {
		ids = append(ids, pack.Manifest.ID)
		if len(pack.Document) == 0 || len(pack.Digest) != 64 {
			t.Errorf("%s: no document or digest", pack.Manifest.ID)
		}
		if !bytes.Contains(pack.Document, []byte("window.SiloVis = {")) {
			t.Errorf("%s: the document does not carry the helper", pack.Manifest.ID)
		}
		if named := namedByAddress(t, pack.Document); len(named) != 0 {
			t.Errorf("%s: the document loads %v by address", pack.Manifest.ID, named)
		}
	}
	// Bars, Ferrofluid, Physarum, Pool and Spectral Range are written by
	// hand; the others are built from web/src/visualizerPacks (make
	// visualizer-packs), one for each of the television's own styles.
	const want = "aurora,bars,ferrofluid,fluid,flythrough,milkdrop,particles,particles-hd,physarum,pool,pulse,ring,spectral-range,waveform"
	if strings.Join(ids, ",") != want {
		t.Fatalf("built-in packs = %v, want %s", ids, want)
	}
	if !IsBuiltin("bars") || !IsBuiltin("particles-hd") || IsBuiltin("my-pack") {
		t.Fatal("IsBuiltin does not tell the built-in packs")
	}
	ferro := packs[2]
	if ferro.Manifest.Tier != TierFull || !ferro.Manifest.Audio.Stereo || ferro.Manifest.QualityLevels != 3 || !ferro.Manifest.CoversView {
		t.Fatalf("ferrofluid's manifest = %+v", ferro.Manifest)
	}
	if !bytes.Contains(ferro.Document, []byte(`{"path":"ferro.frag","type":"text/plain","text":"#version 300 es`)) {
		t.Error("ferrofluid's document does not carry its shader as a file")
	}
	// Spectral Range, Pool and Physarum: full styles with each channel's spectrum,
	// Physarum on WebGPU.
	for _, pack := range packs {
		switch pack.Manifest.ID {
		case "spectral-range", "pool", "physarum":
			m := pack.Manifest
			if m.Tier != TierFull || !m.Audio.Stereo || m.QualityLevels != 3 || !m.CoversView || m.FrameRate != 60 {
				t.Errorf("%s's manifest = %+v", m.ID, m)
			}
			want := "webgl2"
			if m.ID == "physarum" {
				want = "webgpu"
			}
			if len(m.Needs) != 1 || m.Needs[0] != want {
				t.Errorf("%s needs %v, want %s", m.ID, m.Needs, want)
			}
		}
	}
}

// The template pack builds, and builds to the document the preview tool
// (sdk/assemble.mjs) makes of it: a test of the web client holds that file's
// output against the same golden file.
func TestTemplateGolden(t *testing.T) {
	for _, name := range []string{"template", "testdata/tricky"} {
		pack, err := readDir(os.DirFS("sdk/" + name))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		document, err := pack.Document()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		golden := "sdk/testdata/" + pack.Manifest.ID + ".frame.html"
		if *updateGolden {
			if err := os.WriteFile(golden, document, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		want, err := os.ReadFile(golden)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(document, want) {
			t.Errorf("%s builds to another document than %s; run go test ./internal/visualizerpacks -update-visualizer-pack-golden and look at the difference", name, golden)
		}
	}
}

func TestFrameContentSecurityPolicy(t *testing.T) {
	for _, want := range []string{"sandbox allow-scripts;", "default-src 'none'", "connect-src 'none'", "frame-ancestors 'self'"} {
		if !strings.Contains(FrameContentSecurityPolicy, want) {
			t.Errorf("the frame policy lacks %q", want)
		}
	}
	for _, never := range []string{"allow-same-origin", "allow-top-navigation", "allow-popups", "allow-forms", "'self';", "http:", "https:", "*"} {
		if strings.Contains(strings.ReplaceAll(FrameContentSecurityPolicy, "frame-ancestors 'self'", ""), never) {
			t.Errorf("the frame policy has %q", never)
		}
	}
}

// The hand-written packs carry their own copies of the helpers they share
// (each document stands alone): the copies must not drift apart.
func TestBuiltinSharedFilesAlike(t *testing.T) {
	shared := []string{"analysis.js", "cover.js", "glkit.js"}
	entries, err := fs.ReadDir(builtinFS, "builtin")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range shared {
		var first, firstPack string
		count := 0
		for _, entry := range entries {
			data, err := fs.ReadFile(builtinFS, "builtin/"+entry.Name()+"/"+name)
			if err != nil {
				continue
			}
			count++
			if firstPack == "" {
				first, firstPack = string(data), entry.Name()
				continue
			}
			if string(data) != first {
				t.Errorf("builtin/%s/%s differs from builtin/%s/%s", entry.Name(), name, firstPack, name)
			}
		}
		if count < 3 {
			t.Errorf("%s is in %d hand-written packs, want 3 or more", name, count)
		}
	}
}
