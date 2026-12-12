package llm

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

func TestListVoicesReadsKokoroAndPlainLists(t *testing.T) {
	for name, body := range map[string]string{
		"kokoro": `{"voices":[{"id":"bf_emma","name":"bf_emma"},{"id":"af_heart","name":"af_heart"}]}`,
		"names":  `{"voices":["bf_emma","af_heart","af_heart"]}`,
		"bare":   `["bf_emma","af_heart"]`,
	} {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/v1/audio/voices" || r.Header.Get("Authorization") != "Bearer k" {
					http.Error(w, "no", http.StatusNotFound)
					return
				}
				_, _ = w.Write([]byte(body))
			}))
			defer srv.Close()
			voices, err := ListVoices(context.Background(), srv.URL, "k")
			if err != nil || !slices.Equal(voices, []string{"af_heart", "bf_emma"}) {
				t.Fatalf("voices = %v, %v", voices, err)
			}
		})
	}
}

func TestListVoicesUnsupported(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	defer srv.Close()
	if _, err := ListVoices(context.Background(), srv.URL+"/v1", ""); !errors.Is(err, ErrVoiceListingUnsupported) {
		t.Fatalf("err = %v", err)
	}
}

func TestSynthesizeWithWordTimes(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/dev/captioned_speech" {
			http.Error(w, "no", http.StatusNotFound)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"audio": base64.StdEncoding.EncodeToString([]byte("AUDIO")),
			"timestamps": []map[string]any{
				{"word": "It", "start_time": -0.02, "end_time": 0.1},
				{"word": "is", "start_time": 0.1, "end_time": 0.2},
			},
		})
	}))
	defer srv.Close()
	// A base URL with /v1 still finds /dev beside it.
	result, err := Synthesize(context.Background(), srv.URL+"/v1", "", VoiceRequest{Voice: "af_heart", Text: "It is"})
	if err != nil {
		t.Fatal(err)
	}
	if string(result.Audio) != "AUDIO" || result.ContentType != "audio/aac" || len(result.Words) != 2 {
		t.Fatalf("result = %+v", result)
	}
	if result.Words[0] != (VoiceWord{Text: "It", Start: 0, End: 0.1}) {
		t.Fatalf("first word = %+v", result.Words[0])
	}
	if got["voice"] != "af_heart" || got["response_format"] != "aac" || got["speed"] != 1.0 || got["stream"] != false {
		t.Fatalf("request = %v", got)
	}
}

func TestSynthesizeFallsBackWithoutWordTimes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/audio/speech" {
			http.Error(w, "no", http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte("MP3"))
	}))
	defer srv.Close()
	result, err := Synthesize(context.Background(), srv.URL, "", VoiceRequest{Voice: "v", Text: "Hi", Format: "mp3"})
	if err != nil || string(result.Audio) != "MP3" || result.Words != nil || result.ContentType != "audio/mpeg" {
		t.Fatalf("result = %+v, %v", result, err)
	}
}

func TestSynthesizeReportsServerErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "busy", http.StatusServiceUnavailable)
	}))
	defer srv.Close()
	_, err := Synthesize(context.Background(), srv.URL, "", VoiceRequest{Voice: "v", Text: "Hi"})
	var status *HTTPError
	if !errors.As(err, &status) || status.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("err = %v", err)
	}
}
