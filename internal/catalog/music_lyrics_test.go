package catalog

import (
	"slices"
	"testing"
)

func TestParseMusicLyrics(t *testing.T) {
	t.Parallel()
	line := func(ms int, text string) MusicLyricLine { return MusicLyricLine{StartMS: ms, Text: text} }
	tests := []struct {
		name   string
		text   string
		synced bool
		want   []MusicLyricLine
	}{
		{"nothing", "  \n ", false, []MusicLyricLine{}},
		{"plain text keeps its lines and its gaps", "One\nTwo\n\nThree", false,
			[]MusicLyricLine{line(0, "One"), line(0, "Two"), line(0, ""), line(0, "Three")}},
		{"timestamps in hundredths, tags dropped", "[ti:Song]\n[ar:Singer]\n\n[00:02.00]One\n[01:06.50]Two", true,
			[]MusicLyricLine{line(2000, "One"), line(66500, "Two")}},
		{"thousandths, tenths, none, and a colon before the fraction", "[00:01.234]a\n[00:02.5]b\n[00:03]c\n[00:04:25]d", true,
			[]MusicLyricLine{line(1234, "a"), line(2500, "b"), line(3000, "c"), line(4250, "d")}},
		{"a line sung twice has two timestamps, and lines come in order of time", "[00:30.00][00:10.00]Chorus\n[00:20.00]Verse", true,
			[]MusicLyricLine{line(10000, "Chorus"), line(20000, "Verse"), line(30000, "Chorus")}},
		{"an empty timestamped line is a pause", "[00:01.00]One\n[00:05.00]\n[00:09.00]Two", true,
			[]MusicLyricLine{line(1000, "One"), line(5000, ""), line(9000, "Two")}},
		{"an offset shows the lyrics sooner, never before the start", "[offset: +1500]\n[00:01.00]One\n[00:05.00]Two", true,
			[]MusicLyricLine{line(0, "One"), line(3500, "Two")}},
		{"words' own timestamps are dropped", "[00:01.00]<00:01.00>One <00:01.50>word", true,
			[]MusicLyricLine{line(1000, "One word")}},
		{"untimed lines among timed ones are left out", "Intro\n[00:01.00]One", true,
			[]MusicLyricLine{line(1000, "One")}},
		{"a bracket that is no timestamp is text", "[Chorus]\nLa la", false,
			[]MusicLyricLine{line(0, "[Chorus]"), line(0, "La la")}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := ParseMusicLyrics(tt.text)
			if got.Synced != tt.synced || !slices.Equal(got.Lines, tt.want) {
				t.Fatalf("got synced=%v %+v, want synced=%v %+v", got.Synced, got.Lines, tt.synced, tt.want)
			}
		})
	}
}

func TestMusicLyricsWebVTT(t *testing.T) {
	synced := ParseMusicLyrics("[00:01.00]First <line>\n[00:03.50]\n[00:05.00]Second & last\n")
	want := "WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nFirst &lt;line&gt;\n\n00:00:05.000 --> 00:00:15.000\nSecond &amp; last\n"
	if got := string(MusicLyricsWebVTT(synced)); got != want {
		t.Fatalf("WebVTT = %q, want %q", got, want)
	}
	// Plain lyrics have no times to show them at.
	if got := MusicLyricsWebVTT(ParseMusicLyrics("First line\nSecond line\n")); got != nil {
		t.Fatalf("plain lyrics made a subtitle: %q", got)
	}
}
