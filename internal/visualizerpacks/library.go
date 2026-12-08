package visualizerpacks

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/sync/singleflight"

	"github.com/Silo-Server/silo-server/internal/blobstore"
)

// MaxInstalled is the most uploaded packs a server keeps.
const MaxInstalled = 64

// documentCacheBytes bounds the memory the built documents of uploaded packs
// are kept in: a handful of the largest, or every pack of an ordinary
// library. A document that does not fit is built again when it is asked for.
const documentCacheBytes = 128 << 20

// recordAttempts bounds how often an upload records itself again when
// another upload added the pack, or a removal took it away, in between.
const recordAttempts = 5

// KeyPrefix is where uploaded packs live in the assets store: one zip, as it
// was uploaded, at KeyPrefix + <sha256>.zip. A backup carries what is under
// it.
const KeyPrefix = "visualizer-packs/"

var (
	ErrNotFound           = errors.New("visualizerpacks: pack not found")
	ErrBuiltin            = errors.New("visualizerpacks: the pack ships with the server")
	ErrLibraryFull        = errors.New("visualizerpacks: the library is full")
	ErrStorageUnavailable = errors.New("visualizerpacks: pack storage is not configured")
)

// Installed is one pack of the library, built in or uploaded.
type Installed struct {
	Manifest Manifest
	// Digest is the hash of the pack's document; it changes when the
	// document does.
	Digest  string
	Builtin bool
	Enabled bool
	// Bytes is the size of the uploaded zip; 0 for a built-in pack.
	Bytes     int
	UpdatedAt time.Time
}

// DB is the slice of *pgxpool.Pool the library uses.
type DB interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Store keeps uploaded zips in the assets blob store.
type Store interface {
	Put(ctx context.Context, key string, data []byte) error
	Get(ctx context.Context, key string) (io.ReadCloser, blobstore.ObjectInfo, error)
	Delete(ctx context.Context, keys []string) (int, error)
}

// Library is the server's visualizer packs: the built-in ones, and the ones
// an administrator uploaded. An uploaded pack is a row of
// music_visualizer_packs, which holds its manifest, and its zip in the
// assets store. The document it is served as is built from the zip when it
// is first asked for and kept in memory: a new server version, with a new
// helper or new rules, builds it anew.
type Library struct {
	db    DB
	store Store

	documents documentCache
	// building makes one build of a pack's document at a time: the requests
	// that miss the cache while it runs wait for it.
	building singleflight.Group
}

// NewLibrary returns the library. A nil store leaves uploads unavailable;
// the built-in packs are served all the same.
func NewLibrary(db DB, store Store) *Library {
	return &Library{db: db, store: store, documents: documentCache{budget: documentCacheBytes}}
}

// documentCache keeps built documents by the zip's sha256, up to a budget of
// bytes; the one used longest ago goes first.
type documentCache struct {
	mu      sync.Mutex
	budget  int
	bytes   int
	clock   uint64
	entries map[string]*cachedDocument
}

type cachedDocument struct {
	built Built
	used  uint64
}

func (c *documentCache) get(sum string) (Built, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[sum]
	if !ok {
		return Built{}, false
	}
	c.clock++
	entry.used = c.clock
	return entry.built, true
}

func (c *documentCache) put(sum string, built Built) {
	size := len(built.Document)
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.entries[sum]; ok || size > c.budget {
		return
	}
	if c.entries == nil {
		c.entries = map[string]*cachedDocument{}
	}
	for c.bytes+size > c.budget {
		oldest := ""
		for key, entry := range c.entries {
			if oldest == "" || entry.used < c.entries[oldest].used {
				oldest = key
			}
		}
		c.bytes -= len(c.entries[oldest].built.Document)
		delete(c.entries, oldest)
	}
	c.clock++
	c.entries[sum] = &cachedDocument{built: built, used: c.clock}
	c.bytes += size
}

func (c *documentCache) forget(sum string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if entry, ok := c.entries[sum]; ok {
		c.bytes -= len(entry.built.Document)
		delete(c.entries, sum)
	}
}

// HasStorage reports whether packs can be uploaded.
func (l *Library) HasStorage() bool { return l != nil && l.store != nil }

func archiveKey(sum string) string { return KeyPrefix + sum + ".zip" }

type row struct {
	id        string
	sum       string
	manifest  []byte
	bytes     int
	enabled   bool
	updatedAt time.Time
}

const rowColumns = `id, sha256, manifest, bytes, enabled, updated_at`

func scanRow(scanner pgx.Row) (row, error) {
	var r row
	err := scanner.Scan(&r.id, &r.sum, &r.manifest, &r.bytes, &r.enabled, &r.updatedAt)
	return r, err
}

func (r row) installed() (Installed, error) {
	var manifest Manifest
	if err := json.Unmarshal(r.manifest, &manifest); err != nil {
		return Installed{}, fmt.Errorf("reading the manifest of visualizer pack %s: %w", r.id, err)
	}
	// The document's hash is not kept: the zip's stands for it, with the
	// helper's, which the document may carry.
	sum := sha256.Sum256(append([]byte(r.sum), helperSource...))
	return Installed{Manifest: manifest, Digest: hex.EncodeToString(sum[:]), Enabled: r.enabled, Bytes: r.bytes, UpdatedAt: r.updatedAt}, nil
}

// List returns the packs: the built-in ones first, then the uploaded ones by
// name. With enabledOnly, only those a television may draw.
func (l *Library) List(ctx context.Context, enabledOnly bool) ([]Installed, error) {
	out := []Installed{}
	for _, pack := range Builtins() {
		out = append(out, Installed{Manifest: pack.Manifest, Digest: pack.Digest, Builtin: true, Enabled: true})
	}
	rows, err := l.db.Query(ctx, `SELECT `+rowColumns+` FROM music_visualizer_packs WHERE enabled OR NOT $1 ORDER BY lower(manifest->>'name'), id`, enabledOnly)
	if err != nil {
		return nil, fmt.Errorf("listing visualizer packs: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		r, err := scanRow(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning visualizer pack: %w", err)
		}
		pack, err := r.installed()
		if err != nil {
			slog.WarnContext(ctx, "skipping a visualizer pack whose manifest cannot be read", "component", "visualizerpacks", "id", r.id, "error", err)
			continue
		}
		out = append(out, pack)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("listing visualizer packs: %w", err)
	}
	return out, nil
}

// Install checks an uploaded zip and keeps it. A pack whose id is already in
// the library is replaced by the upload, and stays enabled or disabled as it
// was; a new pack is enabled. Reading the zip builds the pack's document, so
// a pack that would build to too large a document is refused here.
func (l *Library) Install(ctx context.Context, data []byte) (Installed, error) {
	if !l.HasStorage() {
		return Installed{}, ErrStorageUnavailable
	}
	pack, err := ReadArchive(data)
	if err != nil {
		return Installed{}, err
	}
	if IsBuiltin(pack.Manifest.ID) {
		return Installed{}, invalid("manifest.id", "%q is the id of a pack that ships with the server", pack.Manifest.ID)
	}
	built, err := build(pack)
	if err != nil {
		return Installed{}, err
	}
	manifest, err := json.Marshal(pack.Manifest)
	if err != nil {
		return Installed{}, fmt.Errorf("encoding visualizer pack manifest: %w", err)
	}
	digest := sha256.Sum256(data)
	sum := hex.EncodeToString(digest[:])

	if err := l.checkRoom(ctx, pack.Manifest.ID); err != nil {
		return Installed{}, err
	}
	if err := l.store.Put(ctx, archiveKey(sum), data); err != nil {
		return Installed{}, fmt.Errorf("storing visualizer pack: %w", err)
	}
	r, replaced, err := l.record(ctx, pack.Manifest.ID, sum, manifest, len(data))
	if err != nil {
		// A zip no row names would never be served or deleted.
		l.deleteArchive(context.WithoutCancel(ctx), sum)
		return Installed{}, err
	}
	if replaced != "" && replaced != sum {
		l.deleteArchive(ctx, replaced)
	}
	l.documents.put(sum, built)
	return r.installed()
}

// checkRoom refuses a new pack when the library is full, before its zip is
// stored. Two uploads racing past it can take the library a little over the
// cap; it bounds an administrator's library, not an attack.
func (l *Library) checkRoom(ctx context.Context, id string) error {
	var known bool
	var count int
	if err := l.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM music_visualizer_packs WHERE id = $1), (SELECT count(*) FROM music_visualizer_packs)`, id).Scan(&known, &count); err != nil {
		return fmt.Errorf("checking the visualizer pack library: %w", err)
	}
	if !known && count >= MaxInstalled {
		return ErrLibraryFull
	}
	return nil
}

// record writes an uploaded pack's row and answers the zip it replaced, if
// any. A replacement locks the row and reads the zip it named as it takes
// its place, so that when two uploads of one pack race, each learns the zip
// it replaced, and no zip is left behind that no row names.
func (l *Library) record(ctx context.Context, id, sum string, manifest []byte, size int) (row, string, error) {
	for range recordAttempts {
		var r row
		var before string
		err := l.db.QueryRow(ctx, `
			WITH prior AS (SELECT id, sha256 FROM music_visualizer_packs WHERE id = $1 FOR UPDATE)
			UPDATE music_visualizer_packs p SET sha256 = $2, manifest = $3, bytes = $4, updated_at = now()
			FROM prior WHERE p.id = prior.id
			RETURNING p.id, p.sha256, p.manifest, p.bytes, p.enabled, p.updated_at, prior.sha256`,
			id, sum, manifest, size).Scan(&r.id, &r.sum, &r.manifest, &r.bytes, &r.enabled, &r.updatedAt, &before)
		if err == nil {
			return r, before, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return row{}, "", fmt.Errorf("recording visualizer pack: %w", err)
		}
		r, err = scanRow(l.db.QueryRow(ctx, `
			INSERT INTO music_visualizer_packs (id, sha256, manifest, bytes)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (id) DO NOTHING
			RETURNING `+rowColumns, id, sum, manifest, size))
		if errors.Is(err, pgx.ErrNoRows) {
			continue // another upload of the pack came first: replace it
		}
		if err != nil {
			return row{}, "", fmt.Errorf("recording visualizer pack: %w", err)
		}
		return r, "", nil
	}
	return row{}, "", fmt.Errorf("recording visualizer pack %s: it changed under each of %d attempts", id, recordAttempts)
}

// deleteArchive removes a zip that no row names any more, unless another
// pack is the same zip under another id, which only a copied row could be.
func (l *Library) deleteArchive(ctx context.Context, sum string) {
	l.documents.forget(sum)
	var named bool
	if err := l.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM music_visualizer_packs WHERE sha256 = $1)`, sum).Scan(&named); err != nil || named {
		return
	}
	if _, err := l.store.Delete(ctx, []string{archiveKey(sum)}); err != nil {
		slog.WarnContext(ctx, "deleting a visualizer pack's zip failed", "component", "visualizerpacks", "sha256", sum, "error", err)
	}
}

// SetEnabled lets televisions draw an uploaded pack, or stops them.
func (l *Library) SetEnabled(ctx context.Context, id string, enabled bool) (Installed, error) {
	if IsBuiltin(id) {
		return Installed{}, ErrBuiltin
	}
	if !ValidID(id) {
		return Installed{}, ErrNotFound
	}
	r, err := scanRow(l.db.QueryRow(ctx, `UPDATE music_visualizer_packs SET enabled = $2, updated_at = now() WHERE id = $1 RETURNING `+rowColumns, id, enabled))
	if errors.Is(err, pgx.ErrNoRows) {
		return Installed{}, ErrNotFound
	}
	if err != nil {
		return Installed{}, fmt.Errorf("updating visualizer pack: %w", err)
	}
	return r.installed()
}

// Delete removes an uploaded pack and its zip.
func (l *Library) Delete(ctx context.Context, id string) error {
	if IsBuiltin(id) {
		return ErrBuiltin
	}
	if !ValidID(id) {
		return ErrNotFound
	}
	var sum string
	err := l.db.QueryRow(ctx, `DELETE FROM music_visualizer_packs WHERE id = $1 RETURNING sha256`, id).Scan(&sum)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("deleting visualizer pack: %w", err)
	}
	// The row is what makes a pack current, so it is already gone; a zip a
	// failed delete leaves behind is unreachable, not served.
	if l.store != nil {
		l.deleteArchive(ctx, sum)
	}
	return nil
}

// Frame returns the document of a pack a television may draw: a built-in
// one, or an uploaded one that is enabled.
func (l *Library) Frame(ctx context.Context, id string) (Built, error) {
	for _, pack := range Builtins() {
		if pack.Manifest.ID == id {
			return pack, nil
		}
	}
	if !ValidID(id) {
		return Built{}, ErrNotFound
	}
	var sum string
	var enabled bool
	err := l.db.QueryRow(ctx, `SELECT sha256, enabled FROM music_visualizer_packs WHERE id = $1`, id).Scan(&sum, &enabled)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !enabled) {
		return Built{}, ErrNotFound
	}
	if err != nil {
		return Built{}, fmt.Errorf("reading visualizer pack: %w", err)
	}
	if built, ok := l.documents.get(sum); ok {
		return built, nil
	}
	if !l.HasStorage() {
		return Built{}, ErrStorageUnavailable
	}
	// The requests that miss while a build runs share it, and the build
	// outlives a request that gives up on it.
	shared, err, _ := l.building.Do(sum, func() (any, error) {
		if built, ok := l.documents.get(sum); ok {
			return built, nil
		}
		built, err := l.buildArchive(context.WithoutCancel(ctx), id, sum)
		if err != nil {
			return Built{}, err
		}
		l.documents.put(sum, built)
		return built, nil
	})
	if err != nil {
		return Built{}, err
	}
	built, _ := shared.(Built)
	return built, nil
}

// buildArchive reads an uploaded pack's zip and builds its document.
func (l *Library) buildArchive(ctx context.Context, id, sum string) (Built, error) {
	reader, _, err := l.store.Get(ctx, archiveKey(sum))
	if err != nil {
		if errors.Is(err, blobstore.ErrNotFound) {
			return Built{}, ErrNotFound
		}
		return Built{}, fmt.Errorf("reading visualizer pack zip: %w", err)
	}
	data, err := io.ReadAll(io.LimitReader(reader, MaxArchiveBytes+1))
	_ = reader.Close()
	if err != nil {
		return Built{}, fmt.Errorf("reading visualizer pack zip: %w", err)
	}
	// The zip was checked when it was uploaded, and is checked again: what
	// is served is only ever what these rules let through.
	pack, err := ReadArchive(data)
	if err != nil {
		return Built{}, fmt.Errorf("visualizer pack %s no longer passes the checks: %w", id, err)
	}
	built, err := build(pack)
	if err != nil {
		return Built{}, fmt.Errorf("visualizer pack %s no longer builds: %w", id, err)
	}
	return built, nil
}
