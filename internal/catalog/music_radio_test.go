package catalog

import (
	"slices"
	"testing"
)

// The parts of a radio score, one at a time against the same seeds: Tom
// Waits tracks tagged rock and blues from the 1980s.
func TestRadioScore(t *testing.T) {
	t.Parallel()
	seeds := []radioTrack{
		{ID: "s1", ArtistKey: "tom waits", ArtistMBID: "waits", Genres: []string{"rock"}, Year: 1985},
		{ID: "s2", ArtistKey: "tom waits", ArtistMBID: "waits", Genres: []string{"rock", "blues"}, Year: 1987},
	}
	skipped := []radioTrack{
		{ID: "k1", ArtistKey: "abba", Genres: []string{"pop", "rock"}},
		{ID: "k2", ArtistKey: "tom waits", Genres: []string{"blues"}},
	}
	p := newRadioProfile(seeds, skipped, map[string]float64{"cohen": 0.8}, map[string]bool{"nick cave": true})
	if p.Genres["rock"] != 1 || p.Genres["blues"] != 0.5 || p.Year != 1986 {
		t.Fatalf("profile: genres %v, year %v; want rock 1, blues 0.5, 1986", p.Genres, p.Year)
	}
	// Skipping a seed artist's track, or a genre the seeds have, is not held
	// against them.
	if p.SkippedArtists["tom waits"] || p.SkippedGenres["rock"] || p.SkippedGenres["blues"] || !p.SkippedArtists["abba"] || !p.SkippedGenres["pop"] {
		t.Fatalf("skips: artists %v, genres %v", p.SkippedArtists, p.SkippedGenres)
	}
	tests := []struct {
		name  string
		track radioTrack
		want  float64
	}{
		{"nothing in common", radioTrack{ArtistKey: "x", Genres: []string{"salsa"}}, 0},
		{"no tags at all", radioTrack{}, 0},
		{"every genre shared", radioTrack{ArtistKey: "x", Genres: []string{"rock"}}, radioWeightGenre},
		{"half the genres shared, half of the seeds have it", radioTrack{ArtistKey: "x", Genres: []string{"blues", "salsa"}}, radioWeightGenre * 0.25},
		{"similar artist", radioTrack{ArtistKey: "leonard cohen", ArtistMBID: "cohen"}, radioWeightSimilarArtist * 0.8},
		{"same artist by name", radioTrack{ArtistKey: "tom waits"}, radioWeightSameArtist},
		{"same artist by id", radioTrack{ArtistKey: "waits, tom", ArtistMBID: "waits"}, radioWeightSameArtist},
		{"same year", radioTrack{ArtistKey: "x", Year: 1986}, radioWeightEra},
		{"ten years apart", radioTrack{ArtistKey: "x", Year: 1996}, radioWeightEra * 0.5},
		{"another era", radioTrack{ArtistKey: "x", Year: 2020}, 0},
		{"played together once", radioTrack{ArtistKey: "x", CoPlays: 1}, radioWeightCoPlay / radioCoPlaySaturation},
		{"played together often", radioTrack{ArtistKey: "x", CoPlays: 50}, radioWeightCoPlay},
		{"liked", radioTrack{ArtistKey: "x", Liked: true}, radioWeightLiked},
		{"by a liked artist", radioTrack{ArtistKey: "nick cave"}, radioWeightLikedArtist},
		{"played before", radioTrack{ArtistKey: "x", Plays: 5}, radioWeightFamiliar},
		{"by a skipped artist", radioTrack{ArtistKey: "abba"}, -radioPenaltySkippedArtist},
		{"in a skipped genre", radioTrack{ArtistKey: "x", Genres: []string{"pop"}}, -radioPenaltySkippedGenre},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := p.score(tt.track, 0); got < tt.want-1e-9 || got > tt.want+1e-9 {
				t.Fatalf("score = %v, want %v", got, tt.want)
			}
		})
	}
	if got := p.score(radioTrack{}, 0.5); got != radioWeightJitter*0.5 {
		t.Fatalf("jitter alone scores %v, want %v", got, radioWeightJitter*0.5)
	}
	// A similar artist outranks the seed artist, so a radio moves on.
	if p.score(radioTrack{ArtistMBID: "cohen"}, 0) <= p.score(radioTrack{ArtistKey: "tom waits"}, 0) {
		t.Fatal("a very similar artist scores no higher than the seed artist")
	}
}

func TestPickRadioTracks(t *testing.T) {
	t.Parallel()
	track := func(id, artist string) radioTrack { return radioTrack{ID: id, ArtistKey: artist} }
	// Scores fall in the order given.
	scored := func(tracks ...radioTrack) ([]radioTrack, map[string]float64) {
		scores := map[string]float64{}
		for i, tr := range tracks {
			scores[tr.ID] = float64(len(tracks) - i)
		}
		return tracks, scores
	}
	tests := []struct {
		name       string
		candidates []radioTrack
		after      []string
		limit      int
		want       []string
	}{
		{"best first", []radioTrack{track("a1", "a"), track("b1", "b"), track("c1", "c")}, nil, 2, []string{"a1", "b1"}},
		{"a third in a row waits for another artist",
			[]radioTrack{track("a1", "a"), track("a2", "a"), track("a3", "a"), track("b1", "b"), track("c1", "c")},
			nil, 10, []string{"a1", "a2", "b1", "c1", "a3"}},
		{"the queue's end counts toward the run",
			[]radioTrack{track("a1", "a"), track("b1", "b"), track("a2", "a")},
			[]string{"a", "a"}, 3, []string{"b1", "a1", "a2"}},
		{"one artist takes no more than its share",
			[]radioTrack{track("a1", "a"), track("a2", "a"), track("b1", "b"), track("a3", "a"), track("c1", "c"), track("a4", "a"), track("d1", "d")},
			nil, 5, []string{"a1", "a2", "b1", "c1", "d1"}},
		{"a library of one artist still plays",
			[]radioTrack{track("a1", "a"), track("a2", "a"), track("a3", "a"), track("a4", "a")},
			nil, 4, []string{"a1", "a2", "a3", "a4"}},
		{"tracks without an artist are not one artist",
			[]radioTrack{track("x1", ""), track("x2", ""), track("x3", "")}, nil, 3, []string{"x1", "x2", "x3"}},
		{"nothing to pick", nil, nil, 5, []string{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			candidates, scores := scored(tt.candidates...)
			if got := pickRadioTracks(candidates, scores, tt.after, tt.limit); !slices.Equal(got, tt.want) {
				t.Fatalf("picked %v, want %v", got, tt.want)
			}
		})
	}
}

// An answer has room for a candidate while its artist is under its share. A
// radio whose candidates leave less room than it was asked for is filled from
// the library instead of giving one artist more.
func TestRadioRoom(t *testing.T) {
	t.Parallel()
	var candidates []radioTrack
	add := func(artist string, count int) {
		for range count {
			candidates = append(candidates, radioTrack{ID: artist + string(rune('a'+len(candidates))), ArtistKey: artist})
		}
	}
	add("tom waits", 30)
	add("the rolling stones", 7)
	add("", 3)
	// A share of 25 tracks is five: five and five, and the three tracks with
	// no artist to count.
	if share, room := radioArtistShare(25), radioRoom(candidates, 25); share != 5 || room != 13 {
		t.Fatalf("share %d, room %d; want 5 and 13", share, room)
	}
	// A short answer still lets an artist have two.
	if share, room := radioArtistShare(3), radioRoom(candidates, 3); share != 2 || room != 7 {
		t.Fatalf("share %d, room %d; want 2 and 7", share, room)
	}
}
