package catalog

import (
	"context"
	"slices"
	"testing"
	"time"
)

// TestMusicRadioDB checks a radio against real rows: it leaves out the seed,
// the queue, tracks without a playable file, tracks just played and a hidden
// library; with similar-artist data the similar artist's tracks come first,
// and without it genres decide; an early skip moves an artist down; and
// seeds nothing resembles still get tracks. Set SILO_TEST_DATABASE_URL to a
// migrated disposable database.
const radioTestWaitsMBID, radioTestCohenMBID = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"

// seedMusicRadio adds to the tracks fixture, which has Rain Dogs (Clap
// Hands, Rain Dogs, and Time without a file), a Lilith Fair track by Paula
// Cole and a track in a hidden library: an album by an artist similar to Tom
// Waits and one of another kind, with genres, years and the similar-artist
// row. It returns the similar artist's person ID.
func seedMusicRadio(t *testing.T, f musicTracksFixture) (cohenArtist int64) {
	t.Helper()
	pool := f.pool
	const waitsMBID, cohenMBID = radioTestWaitsMBID, radioTestCohenMBID
	credit := time.Now().UnixNano()
	addAlbum := func(name, title, artist string, year int) {
		t.Helper()
		credit++
		batchEquivExec(t, pool, `INSERT INTO people (id, name) VALUES ($1, $2)`, credit, artist)
		t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM people WHERE id = $1`, credit) })
		batchEquivExec(t, pool, `INSERT INTO media_items (content_id, type, title, sort_title, year) VALUES ($1, 'music_album', $2, $2, $3)`, f.id(name), title, year)
		batchEquivExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, f.id(name), f.library)
		batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind) VALUES ($1, $2, $1, 10)`, credit, f.id(name))
	}
	addTrack := func(album, name, title string, number int, genres []string, mbid string) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, genres, artist_mbid) VALUES ($1, $2, 1, $3, $4, $5, $6)`,
			f.id(name), f.id(album), number, title, genres, mbid)
		batchEquivExec(t, pool, `INSERT INTO episode_libraries (episode_id, media_folder_id) VALUES ($1, $2)`, f.id(name), f.library)
		batchEquivExec(t, pool, `INSERT INTO media_files (content_id, episode_id, media_folder_id, file_path, duration) VALUES ($1, $2, $3, $4, 180)`,
			f.id(album), f.id(name), f.library, "/"+f.id(name)+".flac")
	}
	addAlbum("cohen", "I'm Your Man", "Leonard Cohen", 1988)
	for i, title := range []string{"First We Take Manhattan", "Everybody Knows", "Tower of Song"} {
		addTrack("cohen", "cohen"+string(rune('a'+i)), title, i+1, []string{"folk"}, cohenMBID)
	}
	cohenArtist = credit
	addAlbum("salsa", "Siembra", "Willie Colón", 1978)
	for i, title := range []string{"Plástico", "Pedro Navaja"} {
		addTrack("salsa", "salsa"+string(rune('a'+i)), title, i+1, []string{"salsa"}, "")
	}
	batchEquivExec(t, pool, `UPDATE media_items SET year = 1985 WHERE content_id = $1`, f.id("rain"))
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{rock}', artist_mbid = $2 WHERE series_id = $1`, f.id("rain"), waitsMBID)
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{rock}' WHERE content_id = $1`, f.id("rainy"))
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{rock}' WHERE content_id = $1`, f.id("hidden"))
	batchEquivExec(t, pool, `INSERT INTO music_similar_artist_fetches (artist_mbid, succeeded) VALUES ($1, true)`, waitsMBID)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM music_similar_artist_fetches WHERE artist_mbid = $1`, waitsMBID)
	})
	batchEquivExec(t, pool, `INSERT INTO music_similar_artists (artist_mbid, similar_mbid, score) VALUES ($1, $2, 0.9)`, waitsMBID, cohenMBID)

	return cohenArtist
}

func TestMusicRadioDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, viewer := f.pool, f.viewer
	ctx := t.Context()
	const waitsMBID = radioTestWaitsMBID
	seedMusicRadio(t, f)

	radio := func(q MusicRadioQuery) []string {
		t.Helper()
		result, err := MusicRadio(ctx, pool, q, viewer)
		if err != nil {
			t.Fatal(err)
		}
		titles := make([]string, 0, len(result.Tracks))
		for _, track := range result.Tracks {
			if track.FileID == 0 || track.AlbumTitle == "" {
				t.Fatalf("radio track %+v is not ready to queue", track)
			}
			titles = append(titles, track.Title)
		}
		return titles
	}
	cohen := []string{"Everybody Knows", "First We Take Manhattan", "Tower of Song"}
	isCohen := func(title string) bool { return slices.Contains(cohen, title) }
	seed := MusicRadioQuery{SeedTrackIDs: []string{f.id("clap")}, Limit: 20}

	// Everything playable but the seed, the file-less track and the hidden
	// library's. The seed artist's other track, in the seed's genre, leads;
	// the similar artist's tracks follow, held to a run of two; the tracks
	// nothing links to the seed come last.
	got := radio(seed)
	sorted := slices.Sorted(slices.Values(got))
	expectTitles(t, "radio from a track", sorted, []string{"Everybody Knows", "First We Take Manhattan", "Pedro Navaja", "Plástico", "Rain Dogs", "Rain Dogs Reprise", "Tower of Song"})
	if got[0] != "Rain Dogs" || !isCohen(got[1]) || !isCohen(got[2]) || isCohen(got[3]) {
		t.Fatalf("radio from a track starts %v; want the seed artist's track, two of the similar artist, then another artist", got[:4])
	}
	if last := got[len(got)-2:]; !slices.Contains(last, "Plástico") || !slices.Contains(last, "Pedro Navaja") {
		t.Fatalf("radio from a track ends %v; want the two tracks of another kind", last)
	}

	// The queue is left out, and its end counts toward an artist's run.
	queued := seed
	queued.ExcludeTrackIDs = []string{f.id("cohena"), f.id("cohenb")}
	queued.AfterTrackIDs = []string{f.id("cohena"), f.id("cohenb")}
	if got := radio(queued); slices.Contains(got, "First We Take Manhattan") || slices.Contains(got, "Everybody Knows") || isCohen(got[0]) {
		t.Fatalf("radio after two queued tracks of one artist: %v; want neither again, nor a third first", got)
	}

	// A track played a moment ago waits; one played yesterday does not.
	for i, play := range []struct {
		track string
		ago   time.Duration
	}{{"cohena", time.Minute}, {"cohenb", 26 * time.Hour}} {
		batchEquivExec(t, pool, `INSERT INTO user_watch_history (id, user_id, profile_id, media_item_id, watched_at, completed, source)
			VALUES ($1, $2, 'p1', $3, now() - make_interval(secs => $4), true, 'playback')`,
			f.id("radio-play")+string(rune('0'+i)), f.userID, f.id(play.track), play.ago.Seconds())
	}
	if got := radio(seed); slices.Contains(got, "First We Take Manhattan") || !slices.Contains(got, "Everybody Knows") {
		t.Fatalf("radio after plays: %v; want the track played a minute ago left out and yesterday's kept", got)
	}
	// A radio that may not read the profile's history knows no play of it.
	unread := seed
	unread.WithoutHistory = true
	if got := radio(unread); !slices.Contains(got, "First We Take Manhattan") {
		t.Fatalf("radio without history: %v; want the track played a minute ago, which it cannot know of", got)
	}

	// An early skip of the similar artist outweighs the likeness.
	skippedRadio := seed
	skippedRadio.SkippedTrackIDs = []string{f.id("cohenc")}
	if got := radio(skippedRadio); isCohen(got[0]) || isCohen(got[1]) {
		t.Fatalf("radio after skipping the similar artist starts %v; want other artists first", got[:2])
	}

	// Without similar-artist data the tracks that share the seed's genre lead.
	batchEquivExec(t, pool, `DELETE FROM music_similar_artists WHERE artist_mbid = $1`, waitsMBID)
	if got := radio(seed); !slices.Contains(got[:2], "Rain Dogs") || !slices.Contains(got[:2], "Rain Dogs Reprise") {
		t.Fatalf("radio without similar artists starts %v; want the two rock tracks", got[:2])
	}

	// A seed with nothing but its artist in common with other tracks is not
	// followed by that artist alone: the rest of the library fills in.
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{}', artist_mbid = '' WHERE content_id = $1`, f.id("clap"))
	if got := radio(seed); len(got) < 6 || got[0] != "Rain Dogs" {
		t.Fatalf("radio from a track that has only its artist: %v; want the artist's track, then the library", got)
	}

	// An album seeds a radio too, and its own tracks, just heard, stay out.
	if got := radio(MusicRadioQuery{SeedAlbumID: f.id("cohen"), Limit: 20}); len(got) == 0 || slices.ContainsFunc(got, isCohen) {
		t.Fatalf("radio from an album: %v; want other tracks than its own", got)
	}

	// Seeds nothing resembles still get a radio, and no seed gets none.
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{}', artist_mbid = '' WHERE series_id = ANY($1)`,
		[]string{f.id("rain"), f.id("lilith"), f.id("cohen"), f.id("salsa")})
	if got := radio(MusicRadioQuery{SeedTrackIDs: []string{f.id("salsaa")}, Limit: 3}); len(got) != 3 {
		t.Fatalf("radio from an untagged track: %v, want 3 tracks", got)
	}
	if got := radio(MusicRadioQuery{SeedTrackIDs: []string{f.id("hidden")}, Limit: 3}); len(got) != 0 {
		t.Fatalf("radio from a track the viewer may not see: %v, want none", got)
	}
}

// TestMusicRadioStartsDB checks what a radio is offered from against real
// rows: the artists like an artist, by the kept similar-artists data and then
// by genre; the genres of the tracks the viewer may see; and that an artist's
// radio and a genre's play their own tracks among others. Set
// SILO_TEST_DATABASE_URL to a migrated disposable database.
func TestMusicRadioStartsDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, viewer := f.pool, f.viewer
	ctx := t.Context()
	cohenArtist := seedMusicRadio(t, f)
	radio := func(q MusicRadioQuery) []string {
		t.Helper()
		result, err := MusicRadio(ctx, pool, q, viewer)
		if err != nil {
			t.Fatal(err)
		}
		titles := make([]string, 0, len(result.Tracks))
		for _, track := range result.Tracks {
			titles = append(titles, track.Title)
		}
		return titles
	}
	isCohen := func(title string) bool {
		return slices.Contains([]string{"Everybody Knows", "First We Take Manhattan", "Tower of Song"}, title)
	}

	// The artists like Tom Waits: the one the kept data names, then none by
	// genre, since no other artist is mostly rock. The genres of the tracks
	// the viewer may see, the hidden library's track not counted.
	artists, err := ListMusicArtists(ctx, pool, MusicArtistsQuery{LibraryID: f.library, Similar: 2}, viewer)
	if err != nil {
		t.Fatal(err)
	}
	like := map[string][]string{}
	for _, artist := range artists.Artists {
		for _, other := range artist.Similar {
			like[artist.Name] = append(like[artist.Name], other.Name)
		}
	}
	expectTitles(t, "artists like Tom Waits", like["Tom Waits"], []string{"Leonard Cohen"})
	expectTitles(t, "artists like Willie Colón", like["Willie Colón"], nil)
	genres, err := ListMusicGenres(ctx, pool, f.library, 0, viewer)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, genre := range genres {
		names = append(names, genre.Genre)
	}
	expectTitles(t, "genres", names, []string{"rock", "folk", "salsa"})
	if genres[1].TrackCount != 3 {
		t.Fatalf("folk tracks: got %d, want 3", genres[1].TrackCount)
	}
	// An artist of the same main genre is like another when no data says more.
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{folk,rock}' WHERE series_id = $1`, f.id("salsa"))
	artists, err = ListMusicArtists(ctx, pool, MusicArtistsQuery{LibraryID: f.library, Similar: 2, SearchPrefix: "leonard"}, viewer)
	if err != nil || len(artists.Artists) != 1 {
		t.Fatalf("artists named leonard: %+v, %v", artists.Artists, err)
	}
	if similar := artists.Artists[0].Similar; len(similar) != 1 || similar[0].Name != "Willie Colón" {
		t.Fatalf("artists like Leonard Cohen by genre: %+v, want Willie Colón", similar)
	}
	batchEquivExec(t, pool, `UPDATE episodes SET genres = '{salsa}' WHERE series_id = $1`, f.id("salsa"))

	// An artist's radio and a genre's play their own tracks among others.
	if got := radio(MusicRadioQuery{SeedArtistID: cohenArtist, Limit: 20}); !slices.ContainsFunc(got, isCohen) || !slices.Contains(got, "Rain Dogs") {
		t.Fatalf("radio from an artist: %v; want the artist's tracks and others", got)
	}
	if got := radio(MusicRadioQuery{SeedGenre: "salsa", Limit: 20}); len(got) < 4 || !slices.Contains(got[:2], "Plástico") || !slices.Contains(got[:2], "Pedro Navaja") {
		t.Fatalf("radio from a genre: %v; want the genre's two tracks first, then others", got)
	}
	if got := radio(MusicRadioQuery{SeedGenre: "polka", Limit: 20}); len(got) != 0 {
		t.Fatalf("radio from a genre no track has: %v, want none", got)
	}
}
