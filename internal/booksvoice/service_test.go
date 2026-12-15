package booksvoice

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/Silo-Server/silo-server/internal/config"
)

// kokoro is a stand-in voice server; down makes it fail.
func kokoro(t *testing.T, calls *atomic.Int32, down bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/v1/audio/voices":
			_, _ = w.Write([]byte(`{"voices":[{"id":"bf_emma"},{"id":"af_heart"}]}`))
		case "/dev/captioned_speech":
			calls.Add(1)
			var body struct{ Input, Voice string }
			_ = json.NewDecoder(r.Body).Decode(&body)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"audio":      base64.StdEncoding.EncodeToString([]byte(body.Voice + ":" + body.Input)),
				"timestamps": []map[string]any{{"word": "Hello", "start_time": 0, "end_time": 0.4}, {"word": "there", "start_time": 0.4, "end_time": 0.9}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func service(t *testing.T, ra config.ReadAloudConfig) *Service {
	cfg := &config.Config{}
	cfg.AI.ReadAloud = ra
	return &Service{Config: func() *config.Config { return cfg }, Dir: t.TempDir()}
}

func TestSayMakesOnceAndKeeps(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "k", BaseURL: srv.URL}}})
	for range 2 {
		said, err := s.Say(context.Background(), "", "  Hello there  ")
		if err != nil {
			t.Fatal(err)
		}
		if said.Voice != "af_heart" || string(said.Audio) != "af_heart:Hello there" || len(said.Words) != 2 || said.Duration != 0.9 {
			t.Fatalf("said = %+v", said)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("made %d times, want once", calls.Load())
	}
}

func TestSayFallsBackToTheSecondProvider(t *testing.T) {
	var calls atomic.Int32
	down := kokoro(t, &calls, true)
	up := kokoro(t, &calls, false)
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "gpu", BaseURL: down.URL}, {ID: "cpu", BaseURL: up.URL}}})
	said, err := s.Say(context.Background(), "bf_emma", "Hi")
	if err != nil || string(said.Audio) != "bf_emma:Hi" {
		t.Fatalf("said = %+v, %v", said, err)
	}
}

func TestSayRefuses(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	if _, err := service(t, config.ReadAloudConfig{}).Say(context.Background(), "", "Hi"); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("no provider: %v", err)
	}
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{BaseURL: srv.URL}}, Voices: []string{"bf_emma"}})
	if _, err := s.Say(context.Background(), "af_heart", "Hi"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("voice not offered: %v", err)
	}
	if _, err := s.Say(context.Background(), "", "   "); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty text: %v", err)
	}
	// Offered voices only: the default is the first offered.
	said, err := s.Say(context.Background(), "", "Hi")
	if err != nil || said.Voice != "bf_emma" {
		t.Fatalf("default = %+v, %v", said, err)
	}
}

func TestVoices(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	v, err := service(t, config.ReadAloudConfig{}).Voices(context.Background())
	if err != nil || v.Available {
		t.Fatalf("no provider = %+v, %v", v, err)
	}
	v, _ = service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{BaseURL: srv.URL}}}).Voices(context.Background())
	if !v.Available || len(v.Voices) != 2 || v.Default != "af_heart" {
		t.Fatalf("listed = %+v", v)
	}
	v, _ = service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{BaseURL: srv.URL}}, Voices: []string{"bf_emma"}, DefaultVoice: "af_heart"}).Voices(context.Background())
	if len(v.Voices) != 1 || v.Default != "bf_emma" || v.WithDownloads {
		t.Fatalf("chosen = %+v", v)
	}
	v, _ = service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{BaseURL: srv.URL}}, DownloadVoice: true}).Voices(context.Background())
	if !v.WithDownloads {
		t.Fatalf("with downloads = %+v", v)
	}
}

func TestFallbackSaysItInItsOwnVoiceAndTheDownProviderRests(t *testing.T) {
	var calls atomic.Int32
	down := kokoro(t, &calls, true)
	up := kokoro(t, &calls, false)
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "gpu", BaseURL: down.URL}, {ID: "cpu", BaseURL: up.URL}}})
	said, err := s.Say(context.Background(), "chatterbox", "Hi")
	if err != nil || said.Voice != "af_heart" || string(said.Audio) != "af_heart:Hi" {
		t.Fatalf("said = %+v, %v", said, err)
	}
	if !s.resting(down.URL) || s.resting(up.URL) {
		t.Fatal("the provider that failed should rest, the other not")
	}
	// Kept under the voice said, so the first provider is asked again later.
	if _, ok := s.cached(cacheKey("chatterbox", "Hi")); ok {
		t.Fatal("the fallback's audio was kept under the voice asked for")
	}
}
