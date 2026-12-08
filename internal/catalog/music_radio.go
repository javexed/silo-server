package catalog

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Silo-Server/silo-server/internal/models"
)

// A music radio answers "what should play after these tracks": tracks of the
// library that resemble the seeds. Every candidate gets a score, the sum of
// the parts below, and the radio plays the highest scores in an order that
// keeps one artist from running on.
//
// The weights say how much each sign of likeness counts against the others.
// Each part is in [0, 1] before its weight, so the weights compare directly.
// They are set by ear, not learned: change them here.
const (
	// The seeds' artist is similar to the track's, by the similar-artists
	// data, times how similar. The strongest sign: it comes from what many
	// people listen to together. Absent without that data.
	radioWeightSimilarArtist = 4.0
	// The share of the track's genres that the seeds have, each counted by
	// the share of seeds that have it.
	radioWeightGenre = 3.0
	// The track is by an artist of the seeds. Below similar artists, so a
	// radio leaves its seed artist.
	radioWeightSameArtist = 2.5
	// The profile played the track within half an hour of a seed, up to
	// radioCoPlaySaturation times.
	radioWeightCoPlay = 2.0
	// How close the track's year is to the seeds': 1 in the same year, 0
	// from radioEraSpan years apart, and 0 for a track without a year.
	radioWeightEra = 1.0
	// The profile likes the track; or likes another track by its artist.
	radioWeightLiked       = 1.0
	radioWeightLikedArtist = 0.5
	// The profile has played the track before, up to
	// radioFamiliarSaturation plays: a radio mixes the known in.
	radioWeightFamiliar = 0.5
	// Taken off for a track by an artist the listener skipped early in this
	// session, and for the share of its genres that skipped tracks had.
	radioPenaltySkippedArtist = 4.0
	radioPenaltySkippedGenre  = 1.5
	// A random part, so that the same seeds do not always give the same
	// radio.
	radioWeightJitter = 1.0

	radioCoPlaySaturation   = 3
	radioFamiliarSaturation = 5
	radioEraSpan            = 20

	// radioCoPlayWindow is how close two plays are to count as played
	// together.
	radioCoPlayWindow = 30 * time.Minute
	// radioRecentlyPlayed keeps out what the profile heard a moment ago.
	radioRecentlyPlayed = 3 * time.Hour
	// radioMaxArtistRun is how many tracks by one artist may follow each
	// other, and radioMaxArtistShare how much of one answer one artist may
	// take (at least two tracks).
	radioMaxArtistRun   = 2
	radioMaxArtistShare = 0.2
	// radioMinArtists is how many artists the candidates must span before a
	// radio does without tracks from the rest of the library.
	radioMinArtists = 8
	// radioCandidatePool bounds the candidates one radio scores, and
	// radioSeedCap the seed tracks read for an album or an artist.
	radioCandidatePool = 3000
	radioSeedCap       = 200
	// musicRadioMaxLimit bounds one answer.
	musicRadioMaxLimit = 100
)

// MusicRadioQuery asks for tracks to play after the seeds. The viewer's
// account and profile come from the access filter.
type MusicRadioQuery struct {
	// The seeds: tracks, the tracks of an album, the tracks of the albums
	// credited to an artist, or tracks of a genre. At least one is set.
	SeedTrackIDs []string
	SeedAlbumID  string
	SeedArtistID int64
	// SeedGenre seeds the radio with tracks of that genre, as a scan folds
	// genres.
	SeedGenre string
	// LibraryID keeps the radio to one library; 0 covers every library the
	// viewer may see.
	LibraryID int
	// ExcludeTrackIDs are never answered: what is already queued.
	ExcludeTrackIDs []string
	// SkippedTrackIDs are tracks the listener skipped early in this
	// session; tracks like them score lower.
	SkippedTrackIDs []string
	// AfterTrackIDs are the last tracks before the answer, oldest first, so
	// that the answer does not run on with their artist.
	AfterTrackIDs []string
	Limit         int
	// WithoutHistory leaves the profile's plays and likes out: no track is
	// scored by them or held back as just played. For a caller that may not
	// read the profile's watch state (an API key without watch:read).
	WithoutHistory bool
}

// radioTrack is what a radio knows of one track when it scores it.
type radioTrack struct {
	ID         string
	ArtistKey  string
	ArtistMBID string
	Genres     []string
	Year       int
	Liked      bool
	Plays      int
	CoPlays    int
}

// radioProfile is what the seeds and the session have in common, which
// candidates are scored against.
type radioProfile struct {
	// Genres maps a genre to the share of seeds that have it.
	Genres map[string]float64
	// Artists and MBIDs are the seeds' artists.
	Artists map[string]bool
	MBIDs   map[string]bool
	// Similar maps a MusicBrainz artist ID to how similar it is to a seed
	// artist, in (0, 1].
	Similar map[string]float64
	// Year is the seeds' mean year; 0 when none has one.
	Year float64
	// LikedArtists are the artists of the profile's liked tracks.
	LikedArtists map[string]bool
	// SkippedArtists and SkippedGenres come from the tracks skipped early.
	SkippedArtists map[string]bool
	SkippedGenres  map[string]bool
}

// newRadioProfile sums up the seeds and the skipped tracks.
func newRadioProfile(seeds, skipped []radioTrack, similar map[string]float64, likedArtists map[string]bool) radioProfile {
	p := radioProfile{
		Genres: map[string]float64{}, Artists: map[string]bool{}, MBIDs: map[string]bool{},
		Similar: similar, LikedArtists: likedArtists,
		SkippedArtists: map[string]bool{}, SkippedGenres: map[string]bool{},
	}
	years, withYear := 0, 0
	for _, seed := range seeds {
		for _, genre := range seed.Genres {
			p.Genres[genre] += 1 / float64(len(seeds))
		}
		if seed.ArtistKey != "" {
			p.Artists[seed.ArtistKey] = true
		}
		if seed.ArtistMBID != "" {
			p.MBIDs[seed.ArtistMBID] = true
		}
		if seed.Year > 0 {
			years += seed.Year
			withYear++
		}
	}
	if withYear > 0 {
		p.Year = float64(years) / float64(withYear)
	}
	for _, track := range skipped {
		// Skipping a seed's own artist says little about the radio's taste.
		if track.ArtistKey != "" && !p.Artists[track.ArtistKey] {
			p.SkippedArtists[track.ArtistKey] = true
		}
		for _, genre := range track.Genres {
			if p.Genres[genre] == 0 {
				p.SkippedGenres[genre] = true
			}
		}
	}
	return p
}

// score is how well a track follows the seeds; higher plays sooner. jitter is
// a random number in [0, 1).
func (p radioProfile) score(t radioTrack, jitter float64) float64 {
	score := radioWeightJitter * jitter
	sameArtist := (t.ArtistKey != "" && p.Artists[t.ArtistKey]) || (t.ArtistMBID != "" && p.MBIDs[t.ArtistMBID])
	if sameArtist {
		score += radioWeightSameArtist
	} else if t.ArtistMBID != "" {
		score += radioWeightSimilarArtist * p.Similar[t.ArtistMBID]
	}
	if len(t.Genres) > 0 {
		shared, skipped := 0.0, 0.0
		for _, genre := range t.Genres {
			shared += p.Genres[genre]
			if p.SkippedGenres[genre] {
				skipped++
			}
		}
		score += radioWeightGenre * shared / float64(len(t.Genres))
		score -= radioPenaltySkippedGenre * skipped / float64(len(t.Genres))
	}
	if p.Year > 0 && t.Year > 0 {
		score += radioWeightEra * max(0, 1-math.Abs(float64(t.Year)-p.Year)/radioEraSpan)
	}
	score += radioWeightCoPlay * min(1, float64(t.CoPlays)/radioCoPlaySaturation)
	score += radioWeightFamiliar * min(1, float64(t.Plays)/radioFamiliarSaturation)
	if t.Liked {
		score += radioWeightLiked
	} else if p.LikedArtists[t.ArtistKey] {
		score += radioWeightLikedArtist
	}
	if p.SkippedArtists[t.ArtistKey] {
		score -= radioPenaltySkippedArtist
	}
	return score
}

// pickRadioTracks orders scored candidates into what plays: best score
// first, except that no artist follows itself more than radioMaxArtistRun
// times, counting the artists of the tracks before the answer (after, oldest
// first), nor takes more than its share of the answer. A candidate held back
// by a run plays as soon as another artist has played. When only one artist
// is left the limits give way, so a library of one artist still plays.
func pickRadioTracks(candidates []radioTrack, scores map[string]float64, after []string, limit int) []string {
	ranked := slices.Clone(candidates)
	slices.SortStableFunc(ranked, func(a, b radioTrack) int {
		switch {
		case scores[a.ID] > scores[b.ID]:
			return -1
		case scores[a.ID] < scores[b.ID]:
			return 1
		default:
			return strings.Compare(a.ID, b.ID)
		}
	})
	perArtist := radioArtistShare(limit)
	taken := map[string]int{}
	trail := slices.Clone(after)
	picked := make([]string, 0, limit)
	runs := func(artist string) bool {
		if artist == "" || len(trail) < radioMaxArtistRun {
			return false
		}
		for _, last := range trail[len(trail)-radioMaxArtistRun:] {
			if last != artist {
				return false
			}
		}
		return true
	}
	for strict := true; len(picked) < limit && len(ranked) > 0; {
		chosen := -1
		for i, candidate := range ranked {
			if strict && (runs(candidate.ArtistKey) || (candidate.ArtistKey != "" && taken[candidate.ArtistKey] >= perArtist)) {
				continue
			}
			chosen = i
			break
		}
		if chosen < 0 {
			// Every candidate left is held back: let the best one play.
			strict = false
			continue
		}
		strict = true
		track := ranked[chosen]
		ranked = slices.Delete(ranked, chosen, chosen+1)
		picked = append(picked, track.ID)
		taken[track.ArtistKey]++
		trail = append(trail, track.ArtistKey)
	}
	return picked
}

// MusicRadio answers the tracks to play after the query's seeds, best
// follow-up first. It reads the library, the profile's plays and likes, and
// the kept similar artists; it calls nothing outside the database. Without
// any sign of likeness (seeds without tags in a library without plays) it
// answers tracks of the library at random, so a radio always plays.
func MusicRadio(ctx context.Context, pool *pgxpool.Pool, q MusicRadioQuery, filter AccessFilter) (MusicTracksResult, error) {
	if pool == nil {
		return MusicTracksResult{}, errors.New("music radio: no database pool")
	}
	limit := q.Limit
	if limit <= 0 || limit > musicRadioMaxLimit {
		limit = musicRadioMaxLimit
	}
	result := MusicTracksResult{Tracks: []MusicTrack{}}
	reader := musicRadioReader{pool: pool, q: q, filter: filter}
	if !reader.prepare() {
		return result, nil
	}
	seeds, err := reader.seeds(ctx)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading seeds: %w", err)
	}
	if len(seeds) == 0 {
		return result, nil
	}
	skipped, err := reader.tracks(ctx, q.SkippedTrackIDs)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading skipped tracks: %w", err)
	}
	before, err := reader.tracks(ctx, q.AfterTrackIDs)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading the queue's end: %w", err)
	}
	similar, err := reader.similarArtists(ctx, seeds)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading similar artists: %w", err)
	}
	likedArtists, err := reader.likedArtists(ctx)
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading liked artists: %w", err)
	}
	profile := newRadioProfile(seeds, skipped, similar, likedArtists)
	seedIDs := make([]string, 0, len(seeds))
	for _, seed := range seeds {
		seedIDs = append(seedIDs, seed.ID)
	}
	candidates, err := reader.candidates(ctx, profile, seedIDs, true)
	if err == nil && (radioRoom(candidates, limit) < limit || radioArtists(candidates) < radioMinArtists) {
		// Too few tracks resemble the seeds, or they are by so few artists
		// that an answer would have to give one more than its share, as for
		// a seed whose only sign is its artist: add tracks of the whole
		// library, which score below the ones that resemble.
		var rest []radioTrack
		rest, err = reader.candidates(ctx, profile, seedIDs, false)
		known := make(map[string]bool, len(candidates))
		for _, candidate := range candidates {
			known[candidate.ID] = true
		}
		for _, candidate := range rest {
			if !known[candidate.ID] {
				candidates = append(candidates, candidate)
			}
		}
	}
	if err != nil {
		return MusicTracksResult{}, fmt.Errorf("music radio: reading candidates: %w", err)
	}
	scores := make(map[string]float64, len(candidates))
	for _, candidate := range candidates {
		scores[candidate.ID] = profile.score(candidate, rand.Float64()) //nolint:gosec // variety, not secrecy
	}
	// The artists just before the answer, in play order.
	byID := make(map[string]radioTrack, len(before))
	for _, track := range before {
		byID[track.ID] = track
	}
	after := make([]string, 0, len(q.AfterTrackIDs))
	for _, id := range q.AfterTrackIDs {
		if track, ok := byID[id]; ok {
			after = append(after, track.ArtistKey)
		}
	}
	picked := pickRadioTracks(candidates, scores, after, limit)
	if len(picked) == 0 {
		return result, nil
	}
	listed, err := ListMusicTracks(ctx, pool, MusicTracksQuery{TrackIDs: picked, Limit: len(picked)}, filter)
	if err != nil {
		return MusicTracksResult{}, err
	}
	order := make(map[string]int, len(picked))
	for i, id := range picked {
		order[id] = i
	}
	slices.SortFunc(listed.Tracks, func(a, b MusicTrack) int { return order[a.ID] - order[b.ID] })
	result.Tracks = listed.Tracks
	return result, nil
}

// radioArtistShare is how many tracks of an answer of limit tracks one artist
// may take.
func radioArtistShare(limit int) int {
	return max(2, int(math.Ceil(float64(limit)*radioMaxArtistShare)))
}

// radioRoom counts the candidates an answer of limit tracks could take with
// no artist over its share: fewer than limit means the share would give way.
func radioRoom(candidates []radioTrack, limit int) int {
	share := radioArtistShare(limit)
	taken := map[string]int{}
	room := 0
	for _, candidate := range candidates {
		if candidate.ArtistKey == "" || taken[candidate.ArtistKey] < share {
			room++
		}
		taken[candidate.ArtistKey]++
	}
	return room
}

// radioArtists counts the artists among candidates.
func radioArtists(candidates []radioTrack) int {
	artists := map[string]bool{}
	for _, candidate := range candidates {
		artists[candidate.ArtistKey] = true
	}
	return len(artists)
}

// musicRadioReader runs a radio's reads under one viewer's access.
type musicRadioReader struct {
	pool   *pgxpool.Pool
	q      MusicRadioQuery
	filter AccessFilter

	// access are the conditions over media_items mi and episodes e that
	// every read shares, and accessArgs their arguments, bound from $1.
	access     []string
	accessArgs []any
}

// radioTrackColumns selects a radioTrack's own columns from episodes e, its
// item mi and the item's album artist; see radioTrackFrom.
const radioTrackColumns = `e.content_id,
	LOWER(BTRIM(COALESCE(NULLIF(BTRIM(e.artist), ''), album_artist.name, ''))) AS artist_key,
	e.artist_mbid, e.genres, COALESCE(mi.year, 0)`

// radioTrackFrom joins a track to its item and the item's album artist.
// $2 is the album artist kind.
const radioTrackFrom = `FROM episodes e
	JOIN media_items mi ON mi.content_id = e.series_id
	LEFT JOIN LATERAL (
		SELECT p.name FROM item_people ip JOIN people p ON p.id = ip.person_id
		WHERE ip.content_id = mi.content_id AND ip.kind = $2
		ORDER BY ip.sort_order, ip.person_id LIMIT 1
	) album_artist ON true`

// prepare builds the shared access conditions. It reports false when the
// viewer may see no library.
func (r *musicRadioReader) prepare() bool {
	r.accessArgs = []any{MusicAlbumItemType, int(models.PersonKindAlbumArtist)}
	argIdx := len(r.accessArgs) + 1
	// A radio plays the tracks a library lists.
	r.access = []string{musicAlbumTypeCondition, musicTrackListedSQL("e")}
	if !appendLibraryAudiobookAccessConditions("mi", 0, r.filter, &r.access, &r.accessArgs, &argIdx) {
		return false
	}
	if r.q.LibraryID > 0 {
		r.access = append(r.access, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM media_item_libraries mil_in WHERE mil_in.content_id = mi.content_id AND mil_in.media_folder_id = $%d)", argIdx))
		r.accessArgs = append(r.accessArgs, r.q.LibraryID)
	}
	return true
}

// readsHistory reports whether the radio reads the profile's plays and likes.
func (r *musicRadioReader) readsHistory() bool {
	return r.filter.UserID > 0 && r.filter.ProfileID != "" && !r.q.WithoutHistory
}

// binder returns the shared arguments and a function that binds one more.
func (r *musicRadioReader) binder() (args *[]any, bind func(any) int) {
	bound := slices.Clone(r.accessArgs)
	return &bound, func(value any) int {
		bound = append(bound, value)
		return len(bound)
	}
}

func scanRadioTracks(rows pgx.Rows, extra bool) ([]radioTrack, error) {
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (radioTrack, error) {
		var t radioTrack
		if !extra {
			return t, row.Scan(&t.ID, &t.ArtistKey, &t.ArtistMBID, &t.Genres, &t.Year)
		}
		return t, row.Scan(&t.ID, &t.ArtistKey, &t.ArtistMBID, &t.Genres, &t.Year, &t.Liked, &t.Plays, &t.CoPlays)
	})
}

// tracks reads the named tracks the viewer may see.
func (r *musicRadioReader) tracks(ctx context.Context, ids []string) ([]radioTrack, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args, bind := r.binder()
	query := fmt.Sprintf(`SELECT %s %s WHERE %s AND e.content_id = ANY($%d::text[])`,
		radioTrackColumns, radioTrackFrom, strings.Join(r.access, " AND "), bind(ids))
	rows, err := r.pool.Query(ctx, query, *args...)
	if err != nil {
		return nil, err
	}
	return scanRadioTracks(rows, false)
}

// seeds reads the query's seed tracks: the named tracks, an album's, or up to
// radioSeedCap of an artist's or of a genre's.
func (r *musicRadioReader) seeds(ctx context.Context) ([]radioTrack, error) {
	seeds, err := r.tracks(ctx, r.q.SeedTrackIDs)
	if err != nil || (r.q.SeedAlbumID == "" && r.q.SeedArtistID <= 0 && r.q.SeedGenre == "") {
		return seeds, err
	}
	args, bind := r.binder()
	conditions := slices.Clone(r.access)
	if r.q.SeedAlbumID != "" {
		conditions = append(conditions, fmt.Sprintf("mi.content_id = $%d", bind(r.q.SeedAlbumID)))
	}
	if r.q.SeedArtistID > 0 {
		conditions = append(conditions, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM item_people ip_by WHERE ip_by.content_id = mi.content_id AND ip_by.kind = $2 AND ip_by.person_id = $%d)",
			bind(r.q.SeedArtistID)))
	}
	if r.q.SeedGenre != "" {
		conditions = append(conditions, fmt.Sprintf("e.genres @> ARRAY[$%d]::text[]", bind(r.q.SeedGenre)))
	}
	query := fmt.Sprintf(`SELECT %s %s WHERE %s ORDER BY random() LIMIT $%d`,
		radioTrackColumns, radioTrackFrom, strings.Join(conditions, " AND "), bind(radioSeedCap))
	rows, err := r.pool.Query(ctx, query, *args...)
	if err != nil {
		return nil, err
	}
	more, err := scanRadioTracks(rows, false)
	return append(seeds, more...), err
}

// similarArtists reads the kept similar artists of the seeds' artists: each
// with its best score against any seed artist. Empty when nothing is kept.
func (r *musicRadioReader) similarArtists(ctx context.Context, seeds []radioTrack) (map[string]float64, error) {
	similar := map[string]float64{}
	var mbids []string
	for _, seed := range seeds {
		if seed.ArtistMBID != "" && !slices.Contains(mbids, seed.ArtistMBID) {
			mbids = append(mbids, seed.ArtistMBID)
		}
	}
	if len(mbids) == 0 {
		return similar, nil
	}
	rows, err := r.pool.Query(ctx, `
		SELECT similar_mbid, MAX(score)::float8 FROM music_similar_artists
		WHERE artist_mbid = ANY($1::text[]) GROUP BY similar_mbid`, mbids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var mbid string
		var score float64
		if err := rows.Scan(&mbid, &score); err != nil {
			return nil, err
		}
		similar[mbid] = score
	}
	return similar, rows.Err()
}

// likedArtists reads the artists of the profile's liked tracks.
func (r *musicRadioReader) likedArtists(ctx context.Context) (map[string]bool, error) {
	liked := map[string]bool{}
	if !r.readsHistory() {
		return liked, nil
	}
	args, bind := r.binder()
	query := fmt.Sprintf(`
		SELECT DISTINCT LOWER(BTRIM(COALESCE(NULLIF(BTRIM(e.artist), ''), album_artist.name, '')))
		%s
		JOIN user_favorites uf ON uf.user_id = $%d AND uf.profile_id = $%d AND uf.media_item_id = e.content_id
		WHERE %s`, radioTrackFrom, bind(r.filter.UserID), bind(r.filter.ProfileID), strings.Join(r.access, " AND "))
	rows, err := r.pool.Query(ctx, query, *args...)
	if err != nil {
		return nil, err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	for _, key := range keys {
		if key != "" {
			liked[key] = true
		}
	}
	return liked, err
}

// candidates reads up to radioCandidatePool tracks a radio may play: with a
// file the viewer can play, not excluded, not a seed track or a track of a
// seed album, and not played a moment ago. With alike set they also resemble the seeds in some way (a genre, an
// artist, a similar artist, a play close to a seed's, a like), the tracks of
// similar artists and co-plays first; without it they are any tracks.
func (r *musicRadioReader) candidates(ctx context.Context, p radioProfile, seedIDs []string, alike bool) ([]radioTrack, error) {
	args, bind := r.binder()
	hasProfile := r.readsHistory()
	seedArg := bind(seedIDs)

	fileConditions := append([]string{"mf.episode_id = e.content_id", playableFileExists}, mediaFileAccessConditions("mf", r.filter, bind)...)
	conditions := append(slices.Clone(r.access),
		"EXISTS (SELECT 1 FROM media_files mf WHERE "+strings.Join(fileConditions, " AND ")+")",
		fmt.Sprintf("NOT (e.content_id = ANY($%d::text[]))", bind(append([]string{}, r.q.ExcludeTrackIDs...))),
	)
	if r.q.SeedArtistID <= 0 && r.q.SeedGenre == "" {
		// Seed tracks and an album's were just heard or are queued. An
		// artist's and a genre's are what the radio is named after: they
		// play, among the rest.
		conditions = append(conditions, fmt.Sprintf("NOT (e.content_id = ANY($%d::text[]))", seedArg))
	}
	liked, plays, coPlays := sqlFalse, "0", "0"
	joins := ""
	if hasProfile {
		userArg, profileArg := bind(r.filter.UserID), bind(r.filter.ProfileID)
		conditions = append(conditions, fmt.Sprintf(`NOT EXISTS (
			SELECT 1 FROM user_watch_history recent
			WHERE recent.user_id = $%d AND recent.profile_id = $%d AND recent.media_item_id = e.content_id
			  AND recent.watched_at > NOW() - make_interval(secs => $%d))`, userArg, profileArg, bind(radioRecentlyPlayed.Seconds())))
		joins = fmt.Sprintf(`
			LEFT JOIN user_favorites uf ON uf.user_id = $%[1]d AND uf.profile_id = $%[2]d AND uf.media_item_id = e.content_id
			LEFT JOIN (
				SELECT media_item_id, COUNT(*)::int AS plays FROM user_watch_history
				WHERE user_id = $%[1]d AND profile_id = $%[2]d GROUP BY media_item_id
			) played ON played.media_item_id = e.content_id
			LEFT JOIN (
				SELECT near.media_item_id, COUNT(*)::int AS co_plays
				FROM user_watch_history seed_play
				JOIN user_watch_history near
				  ON near.user_id = seed_play.user_id AND near.profile_id = seed_play.profile_id
				 AND near.watched_at BETWEEN seed_play.watched_at - make_interval(secs => $%[4]d)
				                         AND seed_play.watched_at + make_interval(secs => $%[4]d)
				WHERE seed_play.user_id = $%[1]d AND seed_play.profile_id = $%[2]d
				  AND seed_play.media_item_id = ANY($%[3]d::text[])
				GROUP BY near.media_item_id
			) together ON together.media_item_id = e.content_id`,
			userArg, profileArg, seedArg, bind(radioCoPlayWindow.Seconds()))
		liked, plays, coPlays = "(uf.media_item_id IS NOT NULL)", "COALESCE(played.plays, 0)", "COALESCE(together.co_plays, 0)"
	}

	related := make([]string, 0, len(p.Similar))
	for mbid := range p.Similar {
		related = append(related, mbid)
	}
	relatedArg := bind(related)
	first := fmt.Sprintf("(e.artist_mbid = ANY($%d::text[]) OR %s > 0)", relatedArg, coPlays)
	if alike {
		genres, artists, mbids := mapKeys(p.Genres), mapKeys(p.Artists), mapKeys(p.MBIDs)
		conditions = append(conditions, fmt.Sprintf(`(
			e.genres && $%d::text[]
			OR e.artist_mbid = ANY($%d::text[]) OR e.artist_mbid = ANY($%d::text[])
			OR LOWER(BTRIM(COALESCE(NULLIF(BTRIM(e.artist), ''), album_artist.name, ''))) = ANY($%d::text[])
			OR %s > 0 OR %s)`,
			bind(genres), relatedArg, bind(mbids), bind(artists), coPlays, liked))
	}
	query := fmt.Sprintf(`SELECT %s, %s, %s, %s %s %s WHERE %s ORDER BY %s DESC, random() LIMIT $%d`,
		radioTrackColumns, liked, plays, coPlays, radioTrackFrom, joins,
		strings.Join(conditions, " AND "), first, bind(radioCandidatePool))
	rows, err := r.pool.Query(ctx, query, *args...)
	if err != nil {
		return nil, err
	}
	return scanRadioTracks(rows, true)
}

// mapKeys returns a map's keys as a slice that is never nil.
func mapKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	return keys
}
