package scanner

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// maxMusicTrackGenres bounds the genres kept for one track.
const maxMusicTrackGenres = 5

// musicGenreJunk are genre values that say nothing about the music: a
// tagger's placeholder, or a catch-all.
var musicGenreJunk = []string{
	"unknown", "unknown genre", "other", "others", "misc", "miscellaneous", "none", "n/a", "na",
	"undefined", "unclassifiable", "genre", "default", "general", "various", "music",
}

// musicGenreSpellings lists, under the name a genre is stored by, the other
// spellings and near-names taggers use for it, so that tracks tagged by
// different tools meet. It is short on purpose: only names that mean the
// same music are folded, and a genre that is not here is kept as its tag has
// it.
var musicGenreSpellings = map[string][]string{
	"rock and roll":     {"rock & roll", "rock n roll", "rock 'n' roll", "rock'n'roll"},
	"progressive rock":  {"prog", "prog rock", "prog-rock"},
	"alternative rock":  {"alt rock", "alt. rock", "alternative", "alternrock"},
	"hip hop":           {"hip-hop", "hiphop", "rap", "hip hop/rap"},
	"rhythm and blues":  {"r&b", "rnb", "r & b", "rhythm & blues"},
	"electronic":        {"electronica", "electro", "electronic music"},
	"soundtrack":        {"soundtracks", "ost", "film soundtrack", "original soundtrack"},
	"country":           {"country & western", "country and western"},
	"singer-songwriter": {"singer/songwriter", "singer songwriter"},
	"classical":         {"classic", "classical music"},
	"world":             {"world music", "international"},
	"oldies":            {"oldie"},
	"children's":        {"kids", "children", "childrens", "children's music"},
	"holiday":           {"christmas", "xmas"},
}

// musicGenreSynonyms maps each spelling in musicGenreSpellings to its genre.
var musicGenreSynonyms = func() map[string]string {
	synonyms := map[string]string{}
	for genre, spellings := range musicGenreSpellings {
		for _, spelling := range spellings {
			synonyms[spelling] = genre
		}
	}
	return synonyms
}()

// musicGenreSeparators splits one genre tag where taggers separate genres.
var musicGenreSeparators = regexp.MustCompile(`[/;,|\x00]`)

// musicTagGenres normalizes a file's genre tag into the genres a radio
// compares tracks by. Taggers write the same genre many ways ("Rock",
// "General Rock", "Pop/Rock", "Prog") and fill the tag when they know nothing
// ("Unknown", "Other"). The tag is split on "/", ";", "," and "|", and a part on " & "
// unless it is one name ("Rock & Roll"); each part
// is lower-cased and trimmed; a leading "&", "and" or "general" goes; an ID3v1 number such
// as "(17)" and the junk values are dropped; synonyms fold onto one name.
// The result keeps the tag's order, without repeats, up to five genres.
func musicTagGenres(raw string) []string {
	var genres []string
	// A known compound is one genre, not its parts.
	if whole, ok := musicGenreSynonyms[musicGenreName(raw)]; ok {
		return []string{whole}
	}
	add := func(name string) {
		if name == "" || slices.Contains(musicGenreJunk, name) || !strings.ContainsFunc(name, unicode.IsLetter) {
			return
		}
		if len(genres) < maxMusicTrackGenres && !slices.Contains(genres, name) {
			genres = append(genres, name)
		}
	}
	for _, part := range musicGenreSeparators.Split(raw, -1) {
		name := strings.Trim(musicGenreName(part), "()[]")
		// "Folk, World, & Country" lists three genres.
		name = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(name, "& "), "and "))
		name = strings.TrimSpace(strings.TrimPrefix(name, "general "))
		if folded, ok := musicGenreSynonyms[name]; ok {
			add(folded)
			continue
		}
		// "Alternative & Punk" names two genres; the names that have an "&"
		// of their own ("rock & roll") were folded above.
		for _, half := range strings.Split(name, " & ") {
			half = strings.TrimSpace(half)
			if folded, ok := musicGenreSynonyms[half]; ok {
				half = folded
			}
			add(half)
		}
	}
	return genres
}

// musicGenreName lower-cases one genre and collapses its spacing.
func musicGenreName(raw string) string {
	return strings.ToLower(strings.Join(strings.Fields(raw), " "))
}

// musicArtistMBIDTags are the tags a track's MusicBrainz artist ID is read
// from, folded as foldMusicTagName folds a tag's name: beets and Picard write
// "MusicBrainz Artist Id" to ID3 and MP4 tags, MUSICBRAINZ_ARTISTID to Vorbis
// comments and "MusicBrainz/Artist Id" to ASF ones.
var musicArtistMBIDTags = []string{"musicbrainzartistid"}

var musicMBIDPattern = regexp.MustCompile(`(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)

// musicTagArtistMBID reads the MusicBrainz ID of a track's artist from its
// file's tags: the first ID when the tag lists several artists, lower-cased,
// or "" without a well-formed one.
func musicTagArtistMBID(tags map[string]string) string {
	keys := make([]string, 0, len(tags))
	for key := range tags {
		if slices.Contains(musicArtistMBIDTags, foldMusicTagName(key)) {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	for _, key := range keys {
		if id := musicMBIDPattern.FindString(tags[key]); id != "" {
			return strings.ToLower(id)
		}
	}
	return ""
}

// foldMusicTagName folds a tag's name to its letters and digits in lower
// case, so that "MusicBrainz Artist Id", "MUSICBRAINZ_ARTISTID" and
// "MusicBrainz/Artist Id" are one name.
func foldMusicTagName(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
}
