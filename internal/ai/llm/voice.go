package llm

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"
)

// Text to speech on an OpenAI-compatible voice server. Kokoro-FastAPI also
// answers POST /dev/captioned_speech with each word's time, which lets a
// reader follow the voice word by word; a server without it is asked
// /v1/audio/speech and gives the audio alone.

// VoiceWord is a word said, with when it starts and ends in the audio, in
// seconds.
type VoiceWord struct {
	Text  string
	Start float64
	End   float64
}

// VoiceRequest is text to say. Format is an audio format the server knows
// (aac, mp3, opus, wav); Speed 1 is the voice's own pace.
type VoiceRequest struct {
	Voice  string
	Text   string
	Speed  float64
	Format string
}

// VoiceResult is the audio for a request. Words is nil when the server does
// not tell word times.
type VoiceResult struct {
	Audio       []byte
	ContentType string
	Words       []VoiceWord
}

// ErrVoiceListingUnsupported means the server answered but has no voice list.
var ErrVoiceListingUnsupported = errors.New("the provider does not list its voices")

const (
	maxVoiceListBytes  = 4 << 20
	maxVoiceAudioBytes = 64 << 20
)

// voiceHTTP never follows a redirect, as modelListHTTP. Speech of a long
// paragraph takes a while on a CPU.
var voiceHTTP = &http.Client{
	Timeout: 120 * time.Second,
	// A voice server on a machine that is off answers nothing: give up on
	// connecting soon, so the fallback reads instead.
	Transport: &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 3 * time.Second}).DialContext,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 110 * time.Second,
		MaxIdleConnsPerHost:   4,
		IdleConnTimeout:       90 * time.Second,
	},
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

// voiceDevURL is where Kokoro-FastAPI serves its /dev routes: beside /v1,
// not under it.
func voiceDevURL(base, path string) string {
	base = strings.TrimRight(base, "/")
	if HasAPIVersion(base) {
		base = base[:strings.LastIndex(base, "/")]
	}
	return base + "/dev/" + path
}

// ListVoices returns the voices a server offers, sorted. Kokoro-FastAPI
// answers {"voices":[{"id":...}]}; a plain list of names is read too.
func ListVoices(ctx context.Context, baseURL, apiKey string) ([]string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpointURL(baseURL, "audio/voices"), nil)
	if err != nil {
		return nil, err
	}
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	resp, err := voiceHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxVoiceListBytes))
	if err != nil {
		return nil, err
	}
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusMethodNotAllowed:
		return nil, ErrVoiceListingUnsupported
	case resp.StatusCode >= 300:
		return nil, &HTTPError{StatusCode: resp.StatusCode, message: fmt.Sprintf("voice list returned %d", resp.StatusCode)}
	}
	voices, ok := decodeVoiceList(body)
	if !ok {
		return nil, ErrVoiceListingUnsupported
	}
	slices.Sort(voices)
	return slices.Compact(voices), nil
}

func decodeVoiceList(body []byte) ([]string, bool) {
	var wrapped struct {
		Voices json.RawMessage `json:"voices"`
	}
	list := json.RawMessage(body)
	if err := json.Unmarshal(body, &wrapped); err == nil && len(wrapped.Voices) > 0 {
		list = wrapped.Voices
	}
	var names []string
	if err := json.Unmarshal(list, &names); err == nil {
		return nonEmpty(names), true
	}
	var objects []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err := json.Unmarshal(list, &objects); err != nil {
		return nil, false
	}
	names = make([]string, 0, len(objects))
	for _, object := range objects {
		if object.ID != "" {
			names = append(names, object.ID)
		} else {
			names = append(names, object.Name)
		}
	}
	return nonEmpty(names), true
}

func nonEmpty(values []string) []string {
	out := values[:0]
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	return out
}

// Synthesize says req.Text. It asks for word times first and falls back to
// the plain speech route when the server has none.
func Synthesize(ctx context.Context, baseURL, apiKey string, req VoiceRequest) (VoiceResult, error) {
	if req.Format == "" {
		req.Format = "aac"
	}
	if req.Speed <= 0 {
		req.Speed = 1
	}
	result, err := synthesizeCaptioned(ctx, baseURL, apiKey, req)
	if !errors.Is(err, errNoCaptions) {
		return result, err
	}
	return synthesizePlain(ctx, baseURL, apiKey, req)
}

var errNoCaptions = errors.New("the provider does not tell word times")

func voicePost(ctx context.Context, url, apiKey string, body any) (*http.Response, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	return voiceHTTP.Do(req)
}

func synthesizeCaptioned(ctx context.Context, baseURL, apiKey string, req VoiceRequest) (VoiceResult, error) {
	resp, err := voicePost(ctx, voiceDevURL(baseURL, "captioned_speech"), apiKey, map[string]any{
		"model": "kokoro", "input": req.Text, "voice": req.Voice, "speed": req.Speed,
		"response_format": req.Format, "stream": false, "return_timestamps": true,
	})
	if err != nil {
		return VoiceResult{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusMethodNotAllowed {
		return VoiceResult{}, errNoCaptions
	}
	if resp.StatusCode >= 300 {
		return VoiceResult{}, &HTTPError{StatusCode: resp.StatusCode, message: fmt.Sprintf("captioned speech returned %d", resp.StatusCode)}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxVoiceAudioBytes*2))
	if err != nil {
		return VoiceResult{}, err
	}
	var decoded struct {
		Audio      string `json:"audio"`
		Timestamps []struct {
			Word      string  `json:"word"`
			StartTime float64 `json:"start_time"`
			EndTime   float64 `json:"end_time"`
		} `json:"timestamps"`
	}
	if err := json.Unmarshal(body, &decoded); err != nil || decoded.Audio == "" {
		return VoiceResult{}, errNoCaptions
	}
	audio, err := base64.StdEncoding.DecodeString(decoded.Audio)
	if err != nil {
		return VoiceResult{}, fmt.Errorf("captioned speech audio is not base64: %w", err)
	}
	words := make([]VoiceWord, 0, len(decoded.Timestamps))
	for _, ts := range decoded.Timestamps {
		// The first word can start a little before 0.
		words = append(words, VoiceWord{Text: ts.Word, Start: max(0, ts.StartTime), End: max(0, ts.EndTime)})
	}
	return VoiceResult{Audio: audio, ContentType: voiceContentType(req.Format), Words: words}, nil
}

func synthesizePlain(ctx context.Context, baseURL, apiKey string, req VoiceRequest) (VoiceResult, error) {
	resp, err := voicePost(ctx, endpointURL(baseURL, "audio/speech"), apiKey, map[string]any{
		"model": "kokoro", "input": req.Text, "voice": req.Voice, "speed": req.Speed,
		"response_format": req.Format,
	})
	if err != nil {
		return VoiceResult{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		return VoiceResult{}, &HTTPError{StatusCode: resp.StatusCode, message: fmt.Sprintf("speech returned %d", resp.StatusCode)}
	}
	audio, err := io.ReadAll(io.LimitReader(resp.Body, maxVoiceAudioBytes+1))
	if err != nil {
		return VoiceResult{}, err
	}
	if len(audio) > maxVoiceAudioBytes {
		return VoiceResult{}, errors.New("speech audio is too large")
	}
	return VoiceResult{Audio: audio, ContentType: voiceContentType(req.Format)}, nil
}

func voiceContentType(format string) string {
	switch format {
	case "aac":
		return "audio/aac"
	case "mp3":
		return "audio/mpeg"
	case "opus":
		return "audio/ogg"
	case "wav":
		return "audio/wav"
	case "flac":
		return "audio/flac"
	}
	return "application/octet-stream"
}
