package visualizerpacks

import (
	"archive/zip"
	"bytes"
	"errors"
	"io"
	"io/fs"
	"path"
	"sort"
	"strings"
	"unicode/utf8"
)

// Pack limits. A pack is served as one document, so these bound a response
// and what a television holds for it.
const (
	// MaxArchiveBytes is the largest zip an upload may be.
	MaxArchiveBytes = 8 << 20
	// MaxUnpackedBytes is the most the files of a pack may come to, unpacked.
	MaxUnpackedBytes = 16 << 20
	// MaxFiles is the most files a pack may have.
	MaxFiles = 200

	maxPathLength = 120
)

// ErrArchiveTooLarge is a zip over MaxArchiveBytes.
var ErrArchiveTooLarge = errors.New("visualizerpacks: archive exceeds the upload limit")

// mediaText is the type of a pack's plain text files.
const mediaText = "text/plain"

// fileType is what a file of a pack is, by its extension.
type fileType struct {
	// media is the type the pack's own code is told the file has.
	media string
	// text files reach the pack as text and must be UTF-8.
	text bool
}

// fileTypes are the files a pack may have. Nothing here is served by itself:
// see Document.
var fileTypes = map[string]fileType{
	".html":  {"text/html", true},
	".js":    {"text/javascript", true},
	".css":   {"text/css", true},
	".json":  {"application/json", true},
	".txt":   {mediaText, true},
	".md":    {"text/markdown", true},
	".glsl":  {mediaText, true},
	".vert":  {mediaText, true},
	".frag":  {mediaText, true},
	".wgsl":  {mediaText, true},
	".milk":  {mediaText, true},
	".png":   {"image/png", false},
	".jpg":   {"image/jpeg", false},
	".jpeg":  {"image/jpeg", false},
	".webp":  {"image/webp", false},
	".gif":   {"image/gif", false},
	".woff2": {"font/woff2", false},
}

// plainNames are files allowed without an extension, as text.
var plainNames = map[string]bool{"LICENSE": true, "NOTICE": true, "README": true}

func typeOf(name string) (fileType, bool) {
	base := path.Base(name)
	if plainNames[base] {
		return fileType{mediaText, true}, true
	}
	kind, ok := fileTypes[strings.ToLower(path.Ext(base))]
	return kind, ok
}

// File is one file of a pack.
type File struct {
	Path string
	Data []byte
}

// Pack is a pack read and checked: its manifest and its files, the manifest
// itself not among them, in the order of their paths.
type Pack struct {
	Manifest Manifest
	Files    []File

	// document is the document newPack built to check the pack, kept for
	// build so that it is not built twice.
	document []byte
}

// file returns the pack's file at name.
func (p *Pack) file(name string) ([]byte, bool) {
	index := sort.Search(len(p.Files), func(i int) bool { return p.Files[i].Path >= name })
	if index < len(p.Files) && p.Files[index].Path == name {
		return p.Files[index].Data, true
	}
	return nil, false
}

// checkPath refuses every name that is not a plain relative path of plain
// segments. A pack's files are never written to a directory, but their names
// are what the pack's code asks for them by, and a name that climbs out of a
// folder has no business in a pack.
func checkPath(name string) error {
	if name == "" || len(name) > maxPathLength {
		return invalid("archive", "a file name is empty or longer than %d bytes", maxPathLength)
	}
	if !utf8.ValidString(name) {
		return invalid("archive", "a file name is not UTF-8")
	}
	if strings.ContainsAny(name, "\\:") || strings.HasPrefix(name, "/") {
		return invalid(name, "file names are relative, with forward slashes and no colon")
	}
	for _, segment := range strings.Split(name, "/") {
		if segment == "" || segment == "." || segment == ".." || strings.HasPrefix(segment, ".") {
			return invalid(name, "file names have no empty, dot or hidden segments")
		}
		for _, r := range segment {
			if r < 0x20 || r == 0x7f {
				return invalid("archive", "a file name has a control character")
			}
		}
	}
	return nil
}

// ReadArchive reads a pack from its zip and checks all of it: the names, the
// kinds and the sizes of its files, and its manifest. The files are read
// into memory, never onto a disk.
func ReadArchive(data []byte) (*Pack, error) {
	if len(data) > MaxArchiveBytes {
		return nil, ErrArchiveTooLarge
	}
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, invalid("archive", "is not a zip file")
	}
	files := map[string][]byte{}
	folded := map[string]bool{}
	total := 0
	for _, entry := range reader.File {
		name := entry.Name
		if strings.HasSuffix(name, "/") && entry.FileInfo().IsDir() {
			if err := checkPath(strings.TrimSuffix(name, "/")); err != nil {
				return nil, err
			}
			continue
		}
		if err := checkPath(name); err != nil {
			return nil, err
		}
		if entry.Mode()&fs.ModeType != 0 {
			return nil, invalid(name, "is not a regular file")
		}
		if name != ManifestName {
			if _, ok := typeOf(name); !ok {
				return nil, invalid(name, "is not a kind of file a pack may have")
			}
		}
		lower := strings.ToLower(name)
		if folded[lower] {
			return nil, invalid(name, "is in the pack twice")
		}
		folded[lower] = true
		if len(folded) > MaxFiles {
			return nil, invalid("archive", "has more than %d files", MaxFiles)
		}
		// What the entry says its size is cannot be believed: read, and count.
		content, err := readEntry(entry, MaxUnpackedBytes-total)
		if err != nil {
			return nil, err
		}
		total += len(content)
		files[name] = content
	}
	manifestData, ok := files[ManifestName]
	if !ok {
		return nil, invalid(ManifestName, "is missing from the root of the pack")
	}
	delete(files, ManifestName)
	manifest, err := ParseManifest(manifestData)
	if err != nil {
		return nil, err
	}
	return newPack(manifest, files)
}

func readEntry(entry *zip.File, room int) ([]byte, error) {
	opened, err := entry.Open()
	if err != nil {
		return nil, invalid(entry.Name, "cannot be read from the zip")
	}
	defer func() { _ = opened.Close() }()
	content, err := io.ReadAll(io.LimitReader(opened, int64(room)+1))
	if err != nil {
		return nil, invalid(entry.Name, "cannot be read from the zip")
	}
	if len(content) > room {
		return nil, invalid("archive", "unpacks to more than %d bytes", MaxUnpackedBytes)
	}
	return content, nil
}

// newPack checks a pack's files against its manifest and against what a
// document can carry, by building the document once.
func newPack(manifest Manifest, files map[string][]byte) (*Pack, error) {
	pack := &Pack{Manifest: manifest, Files: make([]File, 0, len(files))}
	for name, content := range files {
		kind, ok := typeOf(name)
		if !ok {
			return nil, invalid(name, "is not a kind of file a pack may have")
		}
		if kind.text && !utf8.Valid(content) {
			return nil, invalid(name, "is not UTF-8 text")
		}
		pack.Files = append(pack.Files, File{Path: name, Data: content})
	}
	sort.Slice(pack.Files, func(i, j int) bool { return pack.Files[i].Path < pack.Files[j].Path })
	if _, ok := pack.file(manifest.Entry); !ok {
		return nil, invalid("manifest.entry", "names %s, which is not in the pack", manifest.Entry)
	}
	document, err := pack.Document()
	if err != nil {
		return nil, err
	}
	pack.document = document
	return pack, nil
}
