package usercollections

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/backup/userdata"
)

type sameItems struct{}

func (sameItems) Resolve(_ context.Context, id string) (string, bool, error) { return id, true, nil }

// TestCollectionImportRemapsLibrariesDB: a restored collection's smart rules,
// display filter, and sync source name this server's libraries, not the
// source's ids, which can mean unrelated libraries here. A collection whose
// rules would lose their whole library scope is left out rather than widened
// to every library, and a collection keeps its group.
func TestCollectionImportRemapsLibrariesDB(t *testing.T) {
	dsn := os.Getenv("SILO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	sfx := hex.EncodeToString(b)
	var userID int
	if err := pool.QueryRow(ctx, `INSERT INTO users (username, email, password_hash, role, permissions) VALUES ($1::text, $1::text || '@example.test', 'h', 'user', '{}') RETURNING id`, "ucbk-"+sfx).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID) })
	profile := "p-" + sfx
	if _, err := pool.Exec(ctx, `INSERT INTO user_profiles (id, user_id, name, is_primary) VALUES ($1, $2, 'Main', true)`, profile, userID); err != nil {
		t.Fatal(err)
	}
	group := &collectionGroup{Label: "shelf", Title: "Shelf", Name: "Shelf", Slug: "shelf-" + sfx, DefaultSortMode: "manual"}
	doc := collectionsDocument{Collections: []personalCollection{
		{ID: "c1", Name: "Remapped", Type: "smart", WatchFilter: "all", MediaFilter: "all", Items: []string{}, SharedWith: []string{}, Group: group,
			QueryDefinition: json.RawMessage(`{"library_ids":[7,8],"match":"all","groups":[]}`), SortConfig: json.RawMessage(`{}`),
			DisplayQueryDefinition: json.RawMessage(`{"match":"all","groups":[{"match":"all","rules":[{"field":"watched","op":"is","value":false}]}]}`), SourceConfig: json.RawMessage(`{"mode":"","library_ids":[7]}`)},
		{ID: "c2", Name: "Elsewhere", Type: "smart", WatchFilter: "all", MediaFilter: "all", Items: []string{}, SharedWith: []string{},
			QueryDefinition: json.RawMessage(`{"library_ids":[8],"match":"all","groups":[]}`), SortConfig: json.RawMessage(`{}`), SourceConfig: json.RawMessage(`{}`)},
		{ID: "c3", Name: "Source elsewhere", Type: "tmdb", WatchFilter: "all", MediaFilter: "all", Items: []string{}, SharedWith: []string{},
			QueryDefinition: json.RawMessage(`{}`), SortConfig: json.RawMessage(`{}`), SourceConfig: json.RawMessage(`{"mode":"tmdb_preset","preset":"popular","library_ids":[8]}`)},
	}}
	data, _ := json.Marshal(doc)
	target := userdata.Target{Owner: userdata.Owner{UserID: userID, ProfileID: profile}, Items: sameItems{}, Now: time.Now(),
		Library: func(id int) (int, bool) {
			if id == 7 {
				return 70001, true
			}
			return 0, false
		}}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	res, err := BackupData{}.Import(ctx, tx, target, data)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if res.Added != 1 || res.LeftOut != 2 {
		t.Fatalf("import = %+v, want one created and two left out", res)
	}
	var query, display, source, slug string
	if err := pool.QueryRow(ctx, `
		SELECT c.query_definition->>'library_ids', c.display_query_definition->'groups'->0->'rules'->0->>'field', c.source_config->>'library_ids', g.slug
		FROM user_personal_collections c JOIN user_collection_groups g ON g.user_id = c.user_id AND g.id = c.group_id
		WHERE c.user_id = $1 AND c.name = 'Remapped'`, userID).Scan(&query, &display, &source, &slug); err != nil {
		t.Fatal(err)
	}
	if query != "[70001]" || display != "watched" || source != "[70001]" || slug != group.Slug {
		t.Fatalf("restored definitions query %s display %s source %s group %s", query, display, source, slug)
	}
	var others int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM user_personal_collections WHERE user_id = $1 AND name <> 'Remapped'`, userID).Scan(&others); err != nil || others != 0 {
		t.Fatalf("collections that lost their scope were created: %d, %v", others, err)
	}
}

// TestCarriedCollectionsMapToTheImportingProfileDB: importing profile A's
// collections into profile B on the same account maps A's collection to
// B's copy, never to A's original; and a collection the document does not
// carry maps on this server only when B can see it.
func TestCarriedCollectionsMapToTheImportingProfileDB(t *testing.T) {
	dsn := os.Getenv("SILO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SILO_TEST_DATABASE_URL is not set")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	sfx := hex.EncodeToString(b)
	var userID int
	if err := pool.QueryRow(ctx, `INSERT INTO users (username, email, password_hash, role, permissions) VALUES ($1::text, $1::text || '@example.test', 'h', 'user', '{}') RETURNING id`, "ucmap-"+sfx).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID) })
	a, bProfile := "pa-"+sfx, "pb-"+sfx
	for _, p := range []string{a, bProfile} {
		if _, err := pool.Exec(ctx, `INSERT INTO user_profiles (id, user_id, name, is_primary) VALUES ($1, $2, $1, $3)`, p, userID, p == a); err != nil {
			t.Fatal(err)
		}
	}
	create := func(profile, name string) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `INSERT INTO user_personal_collections (id, user_id, profile_id, creator_profile_id, name, collection_type, native)
			VALUES (gen_random_uuid()::text, $1, $2, $2, $3, 'manual', true) RETURNING id`, userID, profile, name).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	original := create(a, "Mine")
	private := create(a, "Private")
	copied := create(bProfile, "Mine") // what the import created for B
	target := userdata.Target{Owner: userdata.Owner{UserID: userID, ProfileID: bProfile}, SameServer: true}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	got, ok, err := MapCarried(ctx, tx, target, map[string]Carried{original: {Name: "Mine"}}, original)
	if err != nil || !ok || got != copied {
		t.Fatalf("A's collection maps to %q (%v, %v), want B's copy %q", got, ok, err, copied)
	}
	if got, ok, err := MapCarried(ctx, tx, target, nil, private); err != nil || ok {
		t.Fatalf("A's private collection maps to %q (%v, %v), want it dropped", got, ok, err)
	}
}

// playlistFixture is one profile with a music album of three tracks (a, b,
// c) and a film, for the playlist backup test.
type playlistFixture struct {
	t            *testing.T
	pool         *pgxpool.Pool
	owner        userdata.Owner
	album, other string
	sfx          string
}

func newPlaylistFixture(t *testing.T) *playlistFixture {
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
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	f := &playlistFixture{t: t, pool: pool, sfx: hex.EncodeToString(b)}
	f.album, f.other = "album-"+f.sfx, "other-"+f.sfx
	if err := pool.QueryRow(t.Context(), `INSERT INTO users (username, email, password_hash, role, permissions) VALUES ($1::text, $1::text || '@example.test', 'h', 'user', '{}') RETURNING id`, "ucpl-"+f.sfx).Scan(&f.owner.UserID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, f.owner.UserID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM media_items WHERE content_id = ANY($1)`, []string{f.album, f.other})
	})
	f.owner.ProfileID = "p-" + f.sfx
	f.exec(`INSERT INTO user_profiles (id, user_id, name, is_primary) VALUES ($1, $2, 'Main', true)`, f.owner.ProfileID, f.owner.UserID)
	f.exec(`INSERT INTO media_items (content_id, type, title, sort_title) VALUES ($1, 'music_album', 'Album', 'Album'), ($2, 'movie', 'Film', 'Film')`, f.album, f.other)
	for i, n := range []string{"a", "b", "c"} {
		f.exec(`INSERT INTO episodes (content_id, series_id, season_number, episode_number, title) VALUES ($1, $2, 1, $3, $1)`, f.track(n), f.album, i+1)
	}
	return f
}

func (f *playlistFixture) track(n string) string { return "track-" + n + "-" + f.sfx }

func (f *playlistFixture) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(f.t.Context(), query, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *playlistFixture) addCollection(name, kind string) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(f.t.Context(), `INSERT INTO user_personal_collections (id, user_id, profile_id, creator_profile_id, name, collection_type, native)
		VALUES (gen_random_uuid()::text, $1, $2, $2, $3, $4, true) RETURNING id`, f.owner.UserID, f.owner.ProfileID, name, kind).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	return id
}

// tracksOf lists the track entries of the collection of that name in order,
// as "track@album".
func (f *playlistFixture) tracksOf(name string) []string {
	f.t.Helper()
	rows, err := f.pool.Query(f.t.Context(), `
		SELECT i.sub_item_id || '@' || i.media_item_id FROM user_personal_collection_items i
		JOIN user_personal_collections c ON c.user_id = i.user_id AND c.id = i.collection_id
		WHERE c.user_id = $1 AND c.name = $2 AND i.sub_item_id <> '' ORDER BY i.position`, f.owner.UserID, name)
	if err != nil {
		f.t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		f.t.Fatal(err)
	}
	return got
}

// entries is what tracksOf returns for the named tracks under the album.
func (f *playlistFixture) entries(names ...string) []string {
	out := make([]string, 0, len(names))
	for _, n := range names {
		out = append(out, f.track(n)+"@"+f.album)
	}
	return out
}

func (f *playlistFixture) inTx(run func(tx pgx.Tx) error) {
	f.t.Helper()
	tx, err := f.pool.Begin(f.t.Context())
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(f.t.Context())) }()
	if err := run(tx); err != nil {
		f.t.Fatal(err)
	}
	if err := tx.Commit(f.t.Context()); err != nil {
		f.t.Fatal(err)
	}
}

func (f *playlistFixture) importDoc(doc collectionsDocument) userdata.Result {
	f.t.Helper()
	data, err := json.Marshal(doc)
	if err != nil {
		f.t.Fatal(err)
	}
	var res userdata.Result
	f.inTx(func(tx pgx.Tx) error {
		var err error
		res, err = BackupData{}.Import(f.t.Context(), tx, userdata.Target{Owner: f.owner, Items: sameItems{}, Now: time.Now()}, data)
		return err
	})
	return res
}

// TestPlaylistTracksSurviveExportAndImportDB: a playlist's tracks are
// exported in playlist order and restored in it, into a new playlist and as
// the missing tracks of an existing one. Each is stored under the album the
// track is on in this catalog, whatever album the document names, and a
// collection that is not a playlist takes no tracks.
func TestPlaylistTracksSurviveExportAndImportDB(t *testing.T) {
	f := newPlaylistFixture(t)
	userID := f.owner.UserID
	playlist := f.addCollection("Road", "playlist")
	for position, n := range []string{"c", "a", "b"} {
		f.exec(`INSERT INTO user_personal_collection_items (user_id, collection_id, media_item_id, sub_item_id, position) VALUES ($1, $2, $3, $4, $5)`,
			userID, playlist, f.album, f.track(n), position)
	}

	var exported userdata.Export
	f.inTx(func(tx pgx.Tx) error {
		var err error
		exported, err = BackupData{}.Export(t.Context(), tx, f.owner, userdata.Keep{})
		return err
	})
	var doc collectionsDocument
	if err := userdata.DecodeStrict(exported.Data, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Collections) != 1 || len(doc.Collections[0].Tracks) != 3 || doc.Collections[0].Tracks[0] != (collectionTrack{TrackID: f.track("c"), AlbumID: f.album}) {
		t.Fatalf("exported %s, want the playlist with its three tracks, track c first", exported.Data)
	}
	if !slices.Contains(exported.Items, f.track("c")) || !slices.Contains(exported.Items, f.album) {
		t.Fatalf("export names the items %v, want the tracks and their album among them", exported.Items)
	}

	// Restored as a new playlist, from a document that names a film as the
	// first track's album.
	f.exec(`DELETE FROM user_personal_collections WHERE user_id = $1 AND id = $2`, userID, playlist)
	f.exec(`DELETE FROM user_personal_collection_items WHERE user_id = $1 AND collection_id = $2`, userID, playlist)
	doc.Collections[0].Tracks[0].AlbumID = f.other
	if res := f.importDoc(doc); res.Added != 1 {
		t.Fatalf("import = %+v, want the playlist created", res)
	}
	if got, want := f.tracksOf("Road"), f.entries("c", "a", "b"); !slices.Equal(got, want) {
		t.Fatalf("restored playlist holds %v, want %v", got, want)
	}

	// An existing playlist gains the track it lacks, after its own; a second
	// import of the same document changes nothing.
	f.exec(`DELETE FROM user_personal_collection_items WHERE user_id = $1 AND sub_item_id = $2`, userID, f.track("c"))
	if res := f.importDoc(doc); res.Updated != 1 {
		t.Fatalf("import into the playlist = %+v, want it updated", res)
	}
	if got, want := f.tracksOf("Road"), f.entries("a", "b", "c"); !slices.Equal(got, want) {
		t.Fatalf("merged playlist holds %v, want %v", got, want)
	}
	if res := f.importDoc(doc); res.Unchanged != 1 {
		t.Fatalf("second import = %+v, want the playlist unchanged", res)
	}

	// A collection of the playlist's name that is not a playlist takes none.
	f.exec(`UPDATE user_personal_collections SET name = 'Kept' WHERE user_id = $1 AND name = 'Road'`, userID)
	f.addCollection("Road", "manual")
	f.importDoc(doc)
	if got := f.tracksOf("Road"); len(got) != 0 {
		t.Fatalf("a manual collection took the tracks %v", got)
	}
}
