package musicsimilar

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const (
	waits = "c3aeb863-7b26-4388-94e8-5a240f2be21b"
	bowie = "5441c29d-3602-4898-b1a1-b77fa23b8e50"
	dylan = "72c536dc-7137-4477-a521-567eeb840fa8"
)

// The client asks for one artist, says only what software it is, and scales
// the dataset's raw scores so the most similar artist has 1. It leaves out
// the artist itself, repeats and rows that are not artists.
func TestListenBrainzSimilarArtists(t *testing.T) {
	t.Parallel()
	var got *http.Request
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		_, _ = w.Write([]byte(`[
			{"artist_mbid": "` + dylan + `", "name": "Bob Dylan", "score": 1613},
			{"artist_mbid": "` + strings.ToUpper(bowie) + `", "name": "David Bowie", "score": 3226},
			{"artist_mbid": "` + waits + `", "score": 9999},
			{"artist_mbid": "` + dylan + `", "score": 5},
			{"artist_mbid": "not-an-id", "score": 10},
			{"artist_mbid": "` + bowie[:35] + `0", "score": 0}]`))
	}))
	defer server.Close()
	client, err := NewListenBrainz(ListenBrainzOptions{BaseURL: server.URL})
	if err != nil {
		t.Fatal(err)
	}
	similar, err := client.SimilarArtists(context.Background(), strings.ToUpper(waits))
	if err != nil {
		t.Fatal(err)
	}
	if len(similar) != 2 || similar[0] != (SimilarArtist{MBID: bowie, Score: 1}) || similar[1] != (SimilarArtist{MBID: dylan, Score: 0.5}) {
		t.Fatalf("similar artists = %+v, want Bowie then Dylan, scaled by the top score", similar)
	}
	if got.URL.Path != "/similar-artists/json" || got.URL.Query().Get("artist_mbids") != waits || got.URL.Query().Get("algorithm") == "" {
		t.Fatalf("request = %s, want the similar-artists dataset for the artist", got.URL)
	}
	if agent := got.Header.Get("User-Agent"); !strings.HasPrefix(agent, "silo-server") || got.Header.Get("Authorization") != "" || len(got.Cookies()) != 0 {
		t.Fatalf("request names itself %q with credentials %q; want the software's name and none", agent, got.Header.Get("Authorization"))
	}
}

func TestListenBrainzRateLimitAndBadInput(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer server.Close()
	client, err := NewListenBrainz(ListenBrainzOptions{BaseURL: server.URL})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.SimilarArtists(context.Background(), waits); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("a 429 answer: got %v, want ErrRateLimited", err)
	}
	if _, err := client.SimilarArtists(context.Background(), "tom waits"); err == nil {
		t.Fatal("a name in place of an ID was sent")
	}
	for _, proxy := range []string{"192.0.2.9:8888", "socks5://host:1", "http://"} {
		if _, err := NewListenBrainz(ListenBrainzOptions{ProxyURL: proxy}); err == nil {
			t.Fatalf("proxy URL %q was accepted", proxy)
		}
	}
}

// With a proxy URL the request goes to the proxy, which is asked for the
// dataset host; without one it goes straight to the host.
func TestListenBrainzUsesItsOwnProxy(t *testing.T) {
	t.Parallel()
	var proxied string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxied = r.URL.String()
		_, _ = w.Write([]byte(`[]`))
	}))
	defer proxy.Close()
	client, err := NewListenBrainz(ListenBrainzOptions{ProxyURL: proxy.URL, BaseURL: "http://dataset.invalid"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.SimilarArtists(context.Background(), waits); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(proxied, "http://dataset.invalid/similar-artists/json?") {
		t.Fatalf("the proxy was asked for %q, want the dataset host's URL", proxied)
	}
}

// Requests are spaced: the second waits out the rest of the interval.
func TestListenBrainzPacesRequests(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`[]`)) }))
	defer server.Close()
	client, err := NewListenBrainz(ListenBrainzOptions{BaseURL: server.URL})
	if err != nil {
		t.Fatal(err)
	}
	var waited []time.Duration
	client.wait = func(_ context.Context, d time.Duration) error { waited = append(waited, d); return nil }
	for range 2 {
		if _, err := client.SimilarArtists(context.Background(), waits); err != nil {
			t.Fatal(err)
		}
	}
	if len(waited) != 1 || waited[0] <= 0 || waited[0] > listenBrainzMinInterval {
		t.Fatalf("waits between two requests = %v, want one of up to %v", waited, listenBrainzMinInterval)
	}
}

type fakeSource struct {
	answers map[string][]SimilarArtist
	errs    map[string]error
	asked   []string
}

func (f *fakeSource) SimilarArtists(_ context.Context, mbid string) ([]SimilarArtist, error) {
	f.asked = append(f.asked, mbid)
	return f.answers[mbid], f.errs[mbid]
}

type fakeStore struct {
	due   []string
	saved map[string]bool
	kept  map[string]int
}

func (f *fakeStore) DueArtists(_ context.Context, _ time.Time, limit int) ([]string, error) {
	var due []string
	for _, mbid := range f.due {
		if _, done := f.saved[mbid]; !done && len(due) < limit {
			due = append(due, mbid)
		}
	}
	return due, nil
}

func (f *fakeStore) Save(_ context.Context, mbid string, similar []SimilarArtist, succeeded bool) error {
	f.saved[mbid] = succeeded
	f.kept[mbid] = len(similar)
	return nil
}

// A run asks about every due artist once. An artist the source fails for is
// recorded as asked and the run goes on; a rate limit ends the run and leaves
// the rest due.
func TestRefresherRun(t *testing.T) {
	t.Parallel()
	many := make([]SimilarArtist, maxKeptPerArtist+10)
	source := &fakeSource{
		answers: map[string][]SimilarArtist{"a": many, "c": {{MBID: "x", Score: 1}}},
		errs:    map[string]error{"b": errors.New("boom"), "d": ErrRateLimited},
	}
	store := &fakeStore{due: []string{"a", "b", "c", "d", "e"}, saved: map[string]bool{}, kept: map[string]int{}}
	result, err := NewRefresher(source, store).Refresh(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if result != (RefreshResult{Fetched: 2, Failed: 1, RateLimited: true}) {
		t.Fatalf("result = %+v, want 2 fetched, 1 failed, rate limited", result)
	}
	if strings.Join(source.asked, "") != "abcd" || store.saved["a"] != true || store.saved["b"] != false || store.kept["a"] != maxKeptPerArtist {
		t.Fatalf("asked %v, saved %v, kept %v", source.asked, store.saved, store.kept)
	}
	if _, asked := store.saved["e"]; asked {
		t.Fatal("an artist after the rate limit was recorded as asked")
	}
	if NewRefresher(nil, store) != nil {
		t.Fatal("a refresher without a source is not nil")
	}
	if result, err := (*Refresher)(nil).Refresh(context.Background(), nil); err != nil || result != (RefreshResult{}) {
		t.Fatalf("a nil refresher ran: %+v, %v", result, err)
	}
}
