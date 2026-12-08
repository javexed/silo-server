package catalog

import (
	"context"
	"testing"
	"time"
)

// seedMusicPlays adds to the tracks fixture, whose albums are credited to Tom
// Waits: a compilation by another album artist with one of his songs, a
// single and a live album, then plays by two profiles. It returns his person
// ID.
func seedMusicPlays(t *testing.T, f musicTracksFixture) (waits int64) {
	t.Helper()
	pool := f.pool
	ctx := t.Context()
	if err := pool.QueryRow(ctx, `SELECT person_id FROM item_people WHERE content_id = $1 AND kind = 10`, f.id("rain")).Scan(&waits); err != nil {
		t.Fatal(err)
	}
	various := waits + 1
	batchEquivExec(t, pool, `INSERT INTO people (id, name) VALUES ($1, 'Various Artists')`, various)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM people WHERE id = $1`, various) })
	credit := time.Now().UnixNano()
	addAlbum := func(name, title string, year int, releaseType string, artist int64) {
		t.Helper()
		credit++
		batchEquivExec(t, pool, `INSERT INTO media_items (content_id, type, title, sort_title, year, album_release_type) VALUES ($1, 'music_album', $2, $2, $3, $4)`,
			f.id(name), title, year, releaseType)
		batchEquivExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, f.id(name), f.library)
		batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind) VALUES ($1, $2, $3, 10)`, credit, f.id(name), artist)
	}
	addTrack := func(album, name, title, artist string, number int) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, artist) VALUES ($1, $2, 1, $3, $4, $5)`,
			f.id(name), f.id(album), number, title, artist)
		batchEquivExec(t, pool, `INSERT INTO episode_libraries (episode_id, media_folder_id) VALUES ($1, $2)`, f.id(name), f.library)
	}
	addAlbum("soundtrack", "One From the Heart", 1982, "compilation", various)
	addTrack("soundtrack", "broken", "Broken Bicycles", " tom waits ", 1)
	addTrack("soundtrack", "other", "Someone Else", "Crystal Gayle", 2)
	addAlbum("single", "Downtown Train", 1985, "", waits)
	addTrack("single", "downtown", "Downtown Train", "", 1)
	addAlbum("live", "Big Time", 1988, "live", waits)
	for i, title := range []string{"16 Shells", "Red Shoes", "Underground", "Cold Cold Ground"} {
		addTrack("live", "live"+title, title, "", i+1)
	}
	// Rain Dogs has three tracks in the fixture; its tags say it is an album.
	batchEquivExec(t, pool, `UPDATE media_items SET year = 1985, album_release_type = 'album' WHERE content_id = $1`, f.id("rain"))

	play := func(profile, track string, ago time.Duration) {
		t.Helper()
		batchEquivExec(t, pool, `INSERT INTO user_watch_history (id, user_id, profile_id, media_item_id, watched_at, completed, source)
			VALUES ($1, $2, $3, $4, now() - make_interval(secs => $5), true, 'playback')`,
			f.id(track)+profile+ago.String(), f.userID, profile, f.id(track), ago.Seconds())
	}
	const day = 24 * time.Hour
	play("p1", "clap", 90*day)
	play("p1", "clap", 80*day)
	play("p1", "rain", 70*day)
	play("p1", "downtown", time.Hour)
	play("p1", "hidden", time.Minute)
	play("p2", "rainy", time.Minute)

	return waits
}

// TestMusicPlaysDB checks the reads behind a music library's home and an
// artist's page against real rows: albums by last play and by plays, the ones
// not played lately, an artist's discography with the albums it appears on and
// each album's release type, artists and tracks by the profile's plays, and
// that another profile's plays and a hidden library's albums stay out. Set
// SILO_TEST_DATABASE_URL to a migrated disposable database.
func TestMusicPlaysDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, viewer := f.pool, f.viewer
	ctx := t.Context()
	waits := seedMusicPlays(t, f)
	const day = 24 * time.Hour

	albums := func(q MusicAlbumsQuery, filter AccessFilter) ([]string, []MusicAlbum) {
		t.Helper()
		result, err := ListMusicAlbums(ctx, pool, q, filter)
		if err != nil {
			t.Fatal(err)
		}
		titles := make([]string, 0, len(result.Albums))
		for _, album := range result.Albums {
			titles = append(titles, album.Title)
		}
		return titles, result.Albums
	}

	// The profile's own plays, the last played first; the hidden library's
	// album and the other profile's play are not there.
	got, listed := albums(MusicAlbumsQuery{Sort: MusicAlbumsByLastPlayed}, viewer)
	expectTitles(t, "by last play", got, []string{"Downtown Train", "Rain Dogs"})
	if rain := listed[1]; rain.PlayCount != 3 || rain.LastPlayedAt == nil || rain.Artist != "Tom Waits" || rain.ArtistID != waits || rain.TrackCount != 3 {
		t.Fatalf("a played album: got %+v, want Tom Waits's Rain Dogs, 3 tracks, 3 plays", rain)
	}
	got, _ = albums(MusicAlbumsQuery{Sort: MusicAlbumsByPlays, IdleFor: 56 * day}, viewer)
	expectTitles(t, "played, but not for eight weeks", got, []string{"Rain Dogs"})
	got, _ = albums(MusicAlbumsQuery{Sort: MusicAlbumsByPlays}, AccessFilter{AllowedLibraryIDs: viewer.AllowedLibraryIDs})
	expectTitles(t, "plays without a profile", got, nil)

	// An artist's discography, oldest first, then the albums without a year:
	// the artist's own albums and the one it appears on, each with its type.
	got, listed = albums(MusicAlbumsQuery{ArtistID: waits, Plays: true}, viewer)
	expectTitles(t, "discography", got, []string{"One From the Heart", "Downtown Train", "Rain Dogs", "Big Time", "Lilith Fair"})
	types := map[string]string{}
	for _, album := range listed {
		types[album.Title] = album.ReleaseType
		if album.AppearsOn != (album.Title == "One From the Heart") {
			t.Fatalf("%s: appears_on = %v", album.Title, album.AppearsOn)
		}
	}
	want := map[string]string{"One From the Heart": "compilation", "Downtown Train": "single", "Rain Dogs": "album", "Big Time": "live", "Lilith Fair": "single"}
	for title, releaseType := range want {
		if types[title] != releaseType {
			t.Fatalf("release type of %s: got %q, want %q", title, types[title], releaseType)
		}
	}
	if listed[2].PlayCount != 3 || listed[3].PlayCount != 0 {
		t.Fatalf("discography plays: got %d and %d, want 3 and 0", listed[2].PlayCount, listed[3].PlayCount)
	}

	// An album's second album artist has it in their discography too, as one
	// of their own, while the album stays listed under its first.
	batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind, sort_order) VALUES ($1, $2, $3, 10, 1)`,
		time.Now().UnixNano(), f.id("live"), waits+1)
	shared, sharedAlbums := albums(MusicAlbumsQuery{ArtistID: waits + 1}, viewer)
	expectTitles(t, "a second album artist's discography", shared, []string{"One From the Heart", "Big Time"})
	if live := sharedAlbums[1]; live.AppearsOn || live.Artist != "Tom Waits" {
		t.Fatalf("an album shared by two album artists: got appears_on = %v under %q, want an own album under Tom Waits", live.AppearsOn, live.Artist)
	}

	// The same albums by title, one release type of them, and the ones a
	// text is in the title or the album artist of.
	byTitle, _ := albums(MusicAlbumsQuery{ArtistID: waits, Sort: MusicAlbumsByTitle}, viewer)
	expectTitles(t, "discography by title", byTitle, []string{"Big Time", "Downtown Train", "Lilith Fair", "One From the Heart", "Rain Dogs"})
	singles, _ := albums(MusicAlbumsQuery{ArtistID: waits, ReleaseType: "single"}, viewer)
	expectTitles(t, "an artist's singles", singles, []string{"Downtown Train", "Lilith Fair"})
	found, _ := albums(MusicAlbumsQuery{Search: "FROM the"}, viewer)
	expectTitles(t, "albums by a part of the title", found, []string{"One From the Heart"})
	found, _ = albums(MusicAlbumsQuery{Search: "various", Sort: MusicAlbumsByTitle}, viewer)
	expectTitles(t, "albums by a part of the album artist", found, []string{"One From the Heart"})
	found, _ = albums(MusicAlbumsQuery{Search: "100%_"}, viewer)
	expectTitles(t, "a search for LIKE's own characters", found, nil)

	// Pages follow the cursor.
	var paged []string
	var after *MusicAlbumCursor
	for range 6 {
		result, err := ListMusicAlbums(ctx, pool, MusicAlbumsQuery{ArtistID: waits, Limit: 2, After: after}, viewer)
		if err != nil {
			t.Fatal(err)
		}
		for _, album := range result.Albums {
			paged = append(paged, album.Title)
		}
		if after = result.Next; after == nil {
			break
		}
	}
	expectTitles(t, "discography, two a page", paged, got)

	// Artists by the profile's plays: only those it played, with every album
	// of theirs counted.
	artists, err := ListMusicArtists(ctx, pool, MusicArtistsQuery{LibraryID: f.library, Sort: MusicArtistSortPlays}, viewer)
	if err != nil {
		t.Fatal(err)
	}
	if len(artists.Artists) != 1 || artists.Artists[0].Name != "Tom Waits" || artists.Artists[0].PlayCount != 4 || artists.Artists[0].AlbumCount != 4 {
		t.Fatalf("artists by plays: got %+v, want Tom Waits alone with 4 plays of 4 albums", artists.Artists)
	}

	// The artist's tracks the profile played, the most played first, and all
	// of the artist's tracks album by album.
	tracks, played := f.titles(t, MusicTracksQuery{Source: MusicTracksPlayed, ArtistID: waits}, viewer)
	expectTitles(t, "an artist's most played tracks", tracks, []string{"Clap Hands", "Downtown Train", "Rain Dogs"})
	if played.Tracks[0].PlayCount != 2 {
		t.Fatalf("most played track: got %d plays, want 2", played.Tracks[0].PlayCount)
	}
	tracks, _ = f.titles(t, MusicTracksQuery{ArtistID: waits}, viewer)
	expectTitles(t, "an artist's tracks, album by album", tracks, []string{
		"Clap Hands", "Rain Dogs", "Time", "Downtown Train", "16 Shells", "Red Shoes", "Underground", "Cold Cold Ground", "Rain Dogs Reprise"})
}

// TestMusicLooseTracksDB checks loose tracks against real rows. Tracks filed
// without an album are held by an item that no listing of albums shows: not
// an artist's discography, not the albums a profile played, not the artist's
// album count. The tracks stay: marked loose, found by title, counted in the
// artist's plays and listed alone on request. Set SILO_TEST_DATABASE_URL to a
// migrated disposable database.
func TestMusicLooseTracksDB(t *testing.T) {
	f := newMusicTracksFixture(t)
	pool, viewer := f.pool, f.viewer
	ctx := t.Context()
	waits := seedMusicPlays(t, f)
	titles := func(q MusicAlbumsQuery) []string {
		t.Helper()
		result, err := ListMusicAlbums(ctx, pool, q, viewer)
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, 0, len(result.Albums))
		for _, album := range result.Albums {
			out = append(out, album.Title)
		}
		return out
	}
	discography := titles(MusicAlbumsQuery{ArtistID: waits})

	batchEquivExec(t, pool, `INSERT INTO media_items (content_id, type, title, sort_title, album_release_type) VALUES ($1, 'music_album', 'Non-Album', 'Non-Album', 'loose')`, f.id("loose"))
	batchEquivExec(t, pool, `INSERT INTO media_item_libraries (content_id, media_folder_id) VALUES ($1, $2)`, f.id("loose"), f.library)
	batchEquivExec(t, pool, `INSERT INTO item_people (id, content_id, person_id, kind) VALUES ($1, $2, $3, 10)`, time.Now().UnixNano(), f.id("loose"), waits)
	batchEquivExec(t, pool, `INSERT INTO episodes (content_id, series_id, season_number, episode_number, title, artist) VALUES ($1, $2, 1, 1, 'Sea of Love', '')`,
		f.id("sea"), f.id("loose"))
	batchEquivExec(t, pool, `INSERT INTO episode_libraries (episode_id, media_folder_id) VALUES ($1, $2)`, f.id("sea"), f.library)
	batchEquivExec(t, pool, `INSERT INTO user_watch_history (id, user_id, profile_id, media_item_id, watched_at, completed, source)
		VALUES ($1, $2, 'p1', $3, now() - interval '100 days', true, 'playback')`, f.id("sea-play"), f.userID, f.id("sea"))

	expectTitles(t, "discography beside loose tracks", titles(MusicAlbumsQuery{ArtistID: waits, Plays: true}), discography)
	expectTitles(t, "played albums beside loose tracks", titles(MusicAlbumsQuery{Sort: MusicAlbumsByPlays, IdleFor: 56 * 24 * time.Hour}), []string{"Rain Dogs"})

	loose, looseTracks := f.titles(t, MusicTracksQuery{ArtistID: waits, Loose: true}, viewer)
	expectTitles(t, "an artist's loose tracks", loose, []string{"Sea of Love"})
	if track := looseTracks.Tracks[0]; !track.Loose || track.Artist != "Tom Waits" {
		t.Fatalf("a loose track: got loose = %v by %q, want a loose track by Tom Waits", track.Loose, track.Artist)
	}
	if found, all := f.titles(t, MusicTracksQuery{Search: "sea of"}, viewer); len(found) != 1 || !all.Tracks[0].Loose {
		t.Fatalf("a loose track is found by title: got %v", found)
	}
	played, _ := f.titles(t, MusicTracksQuery{Source: MusicTracksPlayed, ArtistID: waits}, viewer)
	expectTitles(t, "an artist's most played tracks", played, []string{"Clap Hands", "Downtown Train", "Rain Dogs", "Sea of Love"})

	// The play of the loose track counts for the artist; its item is no album.
	artists, err := ListMusicArtists(ctx, pool, MusicArtistsQuery{LibraryID: f.library, Sort: MusicArtistSortPlays}, viewer)
	if err != nil {
		t.Fatal(err)
	}
	if len(artists.Artists) != 1 || artists.Artists[0].PlayCount != 5 || artists.Artists[0].AlbumCount != 4 {
		t.Fatalf("artists by plays: got %+v, want Tom Waits alone with 5 plays and 4 albums", artists.Artists)
	}
}
