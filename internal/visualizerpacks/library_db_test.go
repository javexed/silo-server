package visualizerpacks

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"strconv"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/blobstore"
)

type memoryStore struct {
	mu      sync.Mutex
	objects map[string][]byte
	gets    int
}

func (s *memoryStore) Put(_ context.Context, key string, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.objects == nil {
		s.objects = map[string][]byte{}
	}
	s.objects[key] = bytes.Clone(data)
	return nil
}

func (s *memoryStore) Get(_ context.Context, key string) (io.ReadCloser, blobstore.ObjectInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gets++
	data, ok := s.objects[key]
	if !ok {
		return nil, blobstore.ObjectInfo{}, blobstore.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(data)), blobstore.ObjectInfo{Key: key, Size: int64(len(data))}, nil
}

func (s *memoryStore) Delete(_ context.Context, keys []string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range keys {
		delete(s.objects, key)
	}
	return len(keys), nil
}

// emptyLibrary returns a library over an emptied music_visualizer_packs
// table and a fresh in-memory store.
func emptyLibrary(t *testing.T) (*memoryStore, *Library) {
	t.Helper()
	dsn := os.Getenv("SILO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM music_visualizer_packs`) })
	if _, err := pool.Exec(t.Context(), `DELETE FROM music_visualizer_packs`); err != nil {
		t.Fatal(err)
	}
	store := new(memoryStore)
	return store, NewLibrary(pool, store)
}

func packZip(t *testing.T, id, version, script string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for name, text := range map[string]string{
		"manifest.json": `{"format":"silo-vis/1","id":"` + id + `","name":"Pack ` + id + `","version":"` + version + `","author":"A Test","license":"MIT","needs":["2d"]}`,
		"index.html":    `<!doctype html><html><head><script src="silo-vis.js"></script></head><body><script src="main.js"></script></body></html>`,
		"main.js":       script,
	} {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(text)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestLibraryInstallListAndFrameDB(t *testing.T) {
	store, lib := emptyLibrary(t)
	ctx := t.Context()

	builtins, err := lib.List(ctx, true)
	if err != nil || len(builtins) != len(Builtins()) || !builtins[0].Builtin {
		t.Fatalf("an empty library lists %+v, %v; want the built-in packs", builtins, err)
	}

	first := packZip(t, "rays", "1.0.0", "SiloVis.ready(); // one")
	pack, err := lib.Install(ctx, first)
	if err != nil || pack.Manifest.ID != "rays" || !pack.Enabled || pack.Builtin || pack.Bytes != len(first) {
		t.Fatalf("install = %+v, %v", pack, err)
	}
	if len(store.objects) != 1 {
		t.Fatalf("stored keys = %d, want the one zip", len(store.objects))
	}
	built, err := lib.Frame(ctx, "rays")
	if err != nil || !bytes.Contains(built.Document, []byte("// one")) || built.Digest == "" {
		t.Fatalf("frame = %q, %v", built.Document, err)
	}

	// Disabled it is kept, not listed for televisions and not served.
	off, err := lib.SetEnabled(ctx, "rays", false)
	if err != nil || off.Enabled {
		t.Fatalf("disable = %+v, %v", off, err)
	}
	if _, err := lib.Frame(ctx, "rays"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("frame of a disabled pack: %v, want ErrNotFound", err)
	}
	shown, _ := lib.List(ctx, true)
	all, _ := lib.List(ctx, false)
	if len(shown) != len(Builtins()) || len(all) != len(Builtins())+1 {
		t.Fatalf("lists = %d shown, %d in all", len(shown), len(all))
	}
}

func TestLibraryReplaceAndDeleteDB(t *testing.T) {
	store, lib := emptyLibrary(t)
	ctx := t.Context()

	pack, err := lib.Install(ctx, packZip(t, "rays", "1.0.0", "SiloVis.ready(); // one"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := lib.SetEnabled(ctx, "rays", false); err != nil {
		t.Fatal(err)
	}

	// The same id again replaces the pack, which stays as it was: disabled.
	// The zip it replaces is deleted.
	second := packZip(t, "rays", "1.1.0", "SiloVis.ready(); // two")
	replaced, err := lib.Install(ctx, second)
	if err != nil || replaced.Manifest.Version != "1.1.0" || replaced.Enabled || replaced.Digest == pack.Digest {
		t.Fatalf("replace = %+v, %v", replaced, err)
	}
	if len(store.objects) != 1 {
		t.Fatalf("stored keys after a replace = %d, want 1", len(store.objects))
	}
	if _, err := lib.SetEnabled(ctx, "rays", true); err != nil {
		t.Fatal(err)
	}
	built, err := lib.Frame(ctx, "rays")
	if err != nil || !bytes.Contains(built.Document, []byte("// two")) {
		t.Fatalf("frame after a replace = %q, %v", built.Document, err)
	}

	// A library opened anew, as after a restart, builds the document from the zip.
	fresh := NewLibrary(lib.db, store)
	if again, err := fresh.Frame(ctx, "rays"); err != nil || !bytes.Equal(again.Document, built.Document) {
		t.Fatalf("frame from a fresh library: %v", err)
	}

	if err := lib.Delete(ctx, "rays"); err != nil {
		t.Fatal(err)
	}
	if len(store.objects) != 0 {
		t.Fatalf("stored keys after a delete = %d, want 0", len(store.objects))
	}
	if _, err := lib.Frame(ctx, "rays"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("frame of a removed pack: %v", err)
	}
	if err := lib.Delete(ctx, "rays"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second delete: %v, want ErrNotFound", err)
	}
}

// Uploads of one pack that race each delete the zip they replaced, so the
// store ends with the one zip the pack's row names; and the requests for a
// document that is not built yet share one build.
func TestLibraryConcurrentUploadsAndFramesDB(t *testing.T) {
	store, lib := emptyLibrary(t)
	ctx := t.Context()
	if _, err := lib.Install(ctx, packZip(t, "rays", "1.0.0", "SiloVis.ready(); // first")); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for i := range 8 {
		wg.Go(func() {
			_, err := lib.Install(ctx, packZip(t, "rays", "1.0."+strconv.Itoa(i+1), "SiloVis.ready(); // "+strconv.Itoa(i)))
			errs <- err
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	var sum string
	if err := lib.db.QueryRow(ctx, `SELECT sha256 FROM music_visualizer_packs WHERE id = 'rays'`).Scan(&sum); err != nil {
		t.Fatal(err)
	}
	if len(store.objects) != 1 || store.objects[archiveKey(sum)] == nil {
		t.Fatalf("stored keys after racing uploads = %d, want only the row's zip", len(store.objects))
	}

	fresh := NewLibrary(lib.db, store)
	store.gets = 0
	frames := make(chan error, 8)
	for range 8 {
		wg.Go(func() {
			_, err := fresh.Frame(ctx, "rays")
			frames <- err
		})
	}
	wg.Wait()
	close(frames)
	for err := range frames {
		if err != nil {
			t.Fatal(err)
		}
	}
	if store.gets != 1 {
		t.Fatalf("eight requests for one document read its zip %d times, want once", store.gets)
	}
}

func TestLibraryRefusalsDB(t *testing.T) {
	store, lib := emptyLibrary(t)
	ctx := t.Context()

	// The packs that ship with the server are not the library's to change.
	if _, err := lib.Install(ctx, packZip(t, "bars", "9.9.9", "SiloVis.ready();")); !isInvalid(err) {
		t.Fatalf("install over a built-in id: %v", err)
	}
	if _, err := lib.SetEnabled(ctx, "bars", false); !errors.Is(err, ErrBuiltin) {
		t.Fatalf("disable a built-in: %v", err)
	}
	if err := lib.Delete(ctx, "bars"); !errors.Is(err, ErrBuiltin) {
		t.Fatalf("delete a built-in: %v", err)
	}
	if built, err := lib.Frame(ctx, "bars"); err != nil || len(built.Document) == 0 {
		t.Fatalf("frame of a built-in: %v", err)
	}
	if _, err := lib.SetEnabled(ctx, "nobody", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("disable an unknown pack: %v", err)
	}

	// A refused zip leaves nothing behind.
	if _, err := lib.Install(ctx, []byte("not a zip")); !isInvalid(err) {
		t.Fatalf("install of a non-zip: %v", err)
	}
	if _, err := lib.Install(ctx, bytes.Repeat([]byte("x"), MaxArchiveBytes+1)); !errors.Is(err, ErrArchiveTooLarge) {
		t.Fatalf("install of an oversize zip: %v", err)
	}
	if len(store.objects) != 0 {
		t.Fatalf("stored keys after refusals = %d", len(store.objects))
	}

	// Without a store nothing can be uploaded; the built-in packs stay.
	bare := NewLibrary(lib.db, nil)
	if bare.HasStorage() {
		t.Fatal("a library without a store says it has one")
	}
	if _, err := bare.Install(ctx, packZip(t, "rays", "1.0.0", "SiloVis.ready();")); !errors.Is(err, ErrStorageUnavailable) {
		t.Fatalf("install without a store: %v", err)
	}
	if list, err := bare.List(ctx, true); err != nil || len(list) != len(Builtins()) {
		t.Fatalf("list without a store = %d, %v", len(list), err)
	}
}

func isInvalid(err error) bool {
	_, ok := AsInvalid(err)
	return ok
}
