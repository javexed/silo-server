package visualizerpacks

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"sort"
	"sync"
)

// The packs that ship with the server. They are packs like any other: the
// same manifest, the same document, the same frame and protocol on the
// television. What sets them apart is that they cannot be removed, and that
// their ids are theirs: an upload may not take one.
//
//go:embed all:builtin
var builtinFS embed.FS

// Built is a pack ready to be served: its manifest, its document, and the
// document's hash, which names this version of it to caches.
type Built struct {
	Manifest Manifest
	Document []byte
	Digest   string
}

func build(pack *Pack) (Built, error) {
	document := pack.document
	if document == nil {
		var err error
		if document, err = pack.Document(); err != nil {
			return Built{}, err
		}
	}
	sum := sha256.Sum256(document)
	return Built{Manifest: pack.Manifest, Document: document, Digest: hex.EncodeToString(sum[:])}, nil
}

var builtins = sync.OnceValue(func() []Built {
	entries, err := fs.ReadDir(builtinFS, "builtin")
	if err != nil {
		panic(fmt.Sprintf("visualizerpacks: reading the built-in packs: %v", err))
	}
	var out []Built
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		var pack *Pack
		folder, err := fs.Sub(builtinFS, "builtin/"+entry.Name())
		if err == nil {
			pack, err = readDir(folder)
		}
		if err == nil && pack.Manifest.ID != entry.Name() {
			err = invalid("manifest.id", "is not the folder's name")
		}
		var built Built
		if err == nil {
			built, err = build(pack)
		}
		if err != nil {
			// A build with a broken pack in it does not start: the tests of
			// this package load them all.
			panic(fmt.Sprintf("visualizerpacks: built-in pack %s: %v", entry.Name(), err))
		}
		out = append(out, built)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Manifest.ID < out[j].Manifest.ID })
	return out
})

// Builtins returns the packs that ship with the server, in the order of
// their ids.
func Builtins() []Built { return builtins() }

// IsBuiltin reports whether id is a pack that ships with the server.
func IsBuiltin(id string) bool {
	for _, pack := range builtins() {
		if pack.Manifest.ID == id {
			return true
		}
	}
	return false
}

// readDir reads a pack from a folder, by the rules ReadArchive reads a zip.
func readDir(fsys fs.FS) (*Pack, error) {
	files := map[string][]byte{}
	total := 0
	err := fs.WalkDir(fsys, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		if err := checkPath(name); err != nil {
			return err
		}
		content, err := fs.ReadFile(fsys, name)
		if err != nil {
			return err
		}
		total += len(content)
		if total > MaxUnpackedBytes || len(files) >= MaxFiles {
			return invalid("archive", "is larger than a pack may be")
		}
		files[name] = content
		return nil
	})
	if err != nil {
		return nil, err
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
