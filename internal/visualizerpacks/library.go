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

	"github.com/Silo-Server/silo-server/internal/blobstore"
)

// MaxInstalled is the most uploaded packs a server keeps.
const MaxInstalled = 64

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

	mu        sync.Mutex
	documents map[string]Built // by the zip's sha256
}

// NewLibrary returns the library. A nil store leaves uploads unavailable;
// the built-in packs are served all the same.
func NewLibrary(db DB, store Store) *Library {
	return &Library{db: db, store: store, documents: map[string]Built{}}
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
// was; a new pack is enabled.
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
	manifest, err := json.Marshal(pack.Manifest)
	if err != nil {
		return Installed{}, fmt.Errorf("encoding visualizer pack manifest: %w", err)
	}
	digest := sha256.Sum256(data)
	sum := hex.EncodeToString(digest[:])

	var before *string
	var count int
	if err := l.db.QueryRow(ctx, `SELECT (SELECT sha256 FROM music_visualizer_packs WHERE id = $1), (SELECT count(*) FROM music_visualizer_packs)`, pack.Manifest.ID).Scan(&before, &count); err != nil {
		return Installed{}, fmt.Errorf("checking the visualizer pack library: %w", err)
	}
	// Two uploads racing past this check can take the library a little over
	// the cap; it bounds an administrator's library, not an attack.
	if before == nil && count >= MaxInstalled {
		return Installed{}, ErrLibraryFull
	}
	if err := l.store.Put(ctx, archiveKey(sum), data); err != nil {
		return Installed{}, fmt.Errorf("storing visualizer pack: %w", err)
	}
	r, err := scanRow(l.db.QueryRow(ctx, `
		INSERT INTO music_visualizer_packs (id, sha256, manifest, bytes)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (id) DO UPDATE SET sha256 = EXCLUDED.sha256, manifest = EXCLUDED.manifest, bytes = EXCLUDED.bytes, updated_at = now()
		RETURNING `+rowColumns, pack.Manifest.ID, sum, manifest, len(data)))
	if err != nil {
		// A zip no row names would never be served or deleted.
		if before == nil || *before != sum {
			l.deleteArchive(context.WithoutCancel(ctx), sum)
		}
		return Installed{}, fmt.Errorf("recording visualizer pack: %w", err)
	}
	if before != nil && *before != sum {
		l.deleteArchive(ctx, *before)
	}
	return r.installed()
}

// deleteArchive removes a zip that no row names any more, unless another
// pack is the same zip under another id, which only a copied row could be.
func (l *Library) deleteArchive(ctx context.Context, sum string) {
	l.mu.Lock()
	delete(l.documents, sum)
	l.mu.Unlock()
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
	l.mu.Lock()
	built, ok := l.documents[sum]
	l.mu.Unlock()
	if ok {
		return built, nil
	}
	if !l.HasStorage() {
		return Built{}, ErrStorageUnavailable
	}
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
	if built, err = build(pack); err != nil {
		return Built{}, fmt.Errorf("visualizer pack %s no longer builds: %w", id, err)
	}
	l.mu.Lock()
	if len(l.documents) >= MaxInstalled*2 {
		clear(l.documents)
	}
	l.documents[sum] = built
	l.mu.Unlock()
	return built, nil
}
