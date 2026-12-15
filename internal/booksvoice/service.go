// Package booksvoice is Silo Books' read-aloud voice: a paragraph of a book
// said by a voice server (ai.read_aloud_provider_id, then the fallback), with
// when each word is said, kept on disk so a paragraph is made once.
package booksvoice

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/Silo-Server/silo-server/internal/ai/llm"
	"github.com/Silo-Server/silo-server/internal/config"
)

const (
	// MaxTextRunes bounds one request: a paragraph, not a chapter.
	MaxTextRunes = 4000
	// format is what the voice server is asked for: AAC plays everywhere
	// Silo Books runs, at a fraction of WAV's size.
	format = "aac"
	// voiceListTTL is how long a provider's voice list is trusted.
	voiceListTTL = 10 * time.Minute
	// fallbackVoice is said when nothing names one: Kokoro's best.
	fallbackVoice = "af_heart"
)

// cacheMaxBytes bounds the audio kept; the oldest goes first (a variable
// for tests).
var cacheMaxBytes int64 = 2 << 30

var (
	// ErrUnavailable means no voice provider is set up.
	ErrUnavailable = errors.New("no read-aloud voice is set up")
	// ErrInvalid means the text or voice cannot be said.
	ErrInvalid = errors.New("invalid read-aloud request")
	// ErrProvider means every provider failed.
	ErrProvider = errors.New("the read-aloud voice did not answer")
)

// Word is a word said, with when it starts and ends, in seconds.
type Word struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

// Said is a paragraph's audio and its word times (none when the provider
// does not tell them).
type Said struct {
	Voice       string  `json:"voice"`
	ContentType string  `json:"content_type"`
	Words       []Word  `json:"words"`
	Duration    float64 `json:"duration"`
	Audio       []byte  `json:"-"`
}

// Voices is what readers are offered.
type Voices struct {
	Available bool
	Voices    []string
	Default   string
	// WithDownloads: a book downloaded for offline reading gets its voice too.
	WithDownloads bool
}

// Service makes and keeps read-aloud audio.
type Service struct {
	Config func() *config.Config
	// Dir is where audio is kept; empty uses the transcode directory.
	Dir string

	mu        sync.Mutex
	inflight  map[string]*call
	listed    map[string]listedVoices
	lastPrune time.Time
	// restingUntil passes over a provider that could not be reached.
	restingUntil map[string]time.Time
	// prep is the books being prepared to listen offline (prepare.go).
	prep preparer
}

type call struct {
	done chan struct{}
	said Said
	err  error
}

type listedVoices struct {
	voices []string
	at     time.Time
}

func (s *Service) readAloud() config.ReadAloudConfig {
	if s.Config == nil {
		return config.ReadAloudConfig{}
	}
	cfg := s.Config()
	if cfg == nil {
		return config.ReadAloudConfig{}
	}
	return cfg.AI.ReadAloud
}

func (s *Service) dir() string {
	if s.Dir != "" {
		return s.Dir
	}
	base := config.DefaultTranscodeDir
	if s.Config != nil {
		if cfg := s.Config(); cfg != nil && cfg.Playback.TranscodeDir != "" {
			base = cfg.Playback.TranscodeDir
		}
	}
	return filepath.Join(base, "read-aloud")
}

// Voices returns the voices readers are offered: the ones the administrator
// chose, else every voice the first provider that answers lists.
func (s *Service) Voices(ctx context.Context) (Voices, error) {
	ra := s.readAloud()
	if len(ra.Providers) == 0 {
		return Voices{}, nil
	}
	voices := slices.Clone(ra.Voices)
	if len(voices) == 0 {
		for _, provider := range ra.Providers {
			if listed, err := s.providerVoices(ctx, provider); err == nil && len(listed) > 0 {
				voices = listed
				break
			}
		}
	}
	return Voices{Available: true, Voices: voices, Default: defaultVoice(ra, voices), WithDownloads: ra.DownloadVoice}, nil
}

func defaultVoice(ra config.ReadAloudConfig, voices []string) string {
	if ra.DefaultVoice != "" && (len(voices) == 0 || slices.Contains(voices, ra.DefaultVoice)) {
		return ra.DefaultVoice
	}
	if slices.Contains(voices, fallbackVoice) || len(voices) == 0 {
		return fallbackVoice
	}
	return voices[0]
}

func (s *Service) providerVoices(ctx context.Context, provider config.ReadAloudProvider) ([]string, error) {
	s.mu.Lock()
	if listed, ok := s.listed[provider.BaseURL]; ok && time.Since(listed.at) < voiceListTTL {
		s.mu.Unlock()
		return listed.voices, nil
	}
	s.mu.Unlock()
	listCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	voices, err := llm.ListVoices(listCtx, provider.BaseURL, provider.APIKey)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	if s.listed == nil {
		s.listed = map[string]listedVoices{}
	}
	s.listed[provider.BaseURL] = listedVoices{voices: voices, at: time.Now()}
	s.mu.Unlock()
	return voices, nil
}

// Say returns text said by voice (the default when empty), from the cache
// when it was said before.
func (s *Service) Say(ctx context.Context, voice, text string) (Said, error) {
	ra := s.readAloud()
	if len(ra.Providers) == 0 {
		return Said{}, ErrUnavailable
	}
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > MaxTextRunes {
		return Said{}, fmt.Errorf("%w: text must be 1 to %d characters", ErrInvalid, MaxTextRunes)
	}
	voice = strings.TrimSpace(voice)
	if voice == "" {
		voice = defaultVoice(ra, ra.Voices)
	}
	if len(ra.Voices) > 0 && !slices.Contains(ra.Voices, voice) {
		return Said{}, fmt.Errorf("%w: voice %q is not offered", ErrInvalid, voice)
	}
	if len(voice) > 80 || strings.ContainsAny(voice, "/\\\n") {
		return Said{}, fmt.Errorf("%w: voice name", ErrInvalid)
	}
	key := cacheKey(voice, text)
	if said, ok := s.cached(key); ok {
		return said, nil
	}

	s.mu.Lock()
	if s.inflight == nil {
		s.inflight = map[string]*call{}
	}
	if c, ok := s.inflight[key]; ok {
		s.mu.Unlock()
		select {
		case <-c.done:
			return c.said, c.err
		case <-ctx.Done():
			return Said{}, ctx.Err()
		}
	}
	c := &call{done: make(chan struct{})}
	s.inflight[key] = c
	s.mu.Unlock()
	s.liveStarted()
	defer s.liveEnded()

	// The paragraph is made even when this reader goes: it is kept, and the
	// next one to ask is answered from the cache.
	c.said, c.err = s.make(context.WithoutCancel(ctx), ra.Providers, voice, text, key)
	close(c.done)
	s.mu.Lock()
	delete(s.inflight, key)
	s.mu.Unlock()
	return c.said, c.err
}

func (s *Service) make(ctx context.Context, providers []config.ReadAloudProvider, voice, text, key string) (Said, error) {
	var lastErr error
	for _, provider := range providers {
		if s.resting(provider.BaseURL) {
			continue
		}
		// A provider without the voice (a fallback with other voices) says
		// it in its own default, kept under that voice, not the one asked.
		use, useKey := voice, key
		if listed, err := s.providerVoices(ctx, provider); err == nil && len(listed) > 0 && !slices.Contains(listed, voice) {
			use = fallbackVoice
			if !slices.Contains(listed, use) {
				use = listed[0]
			}
			useKey = cacheKey(use, text)
			if said, ok := s.cached(useKey); ok {
				return said, nil
			}
		} else if err != nil && !errors.Is(err, llm.ErrVoiceListingUnsupported) && isUnreachable(err) {
			s.rest(provider.BaseURL)
			lastErr = err
			continue
		}
		sayCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		result, err := llm.Synthesize(sayCtx, provider.BaseURL, provider.APIKey, llm.VoiceRequest{Voice: use, Text: text, Format: format})
		cancel()
		if err != nil {
			if isUnreachable(err) {
				s.rest(provider.BaseURL)
			}
			lastErr = err
			continue
		}
		said := Said{Voice: use, ContentType: result.ContentType, Audio: result.Audio, Words: make([]Word, len(result.Words))}
		for i, word := range result.Words {
			said.Words[i] = Word{Text: word.Text, Start: word.Start, End: word.End}
		}
		if n := len(said.Words); n > 0 {
			said.Duration = said.Words[n-1].End
		}
		s.keep(useKey, said)
		return said, nil
	}
	return Said{}, fmt.Errorf("%w: %v", ErrProvider, lastErr)
}

// restFor is how long a provider that could not be reached is passed over.
const restFor = time.Minute

// isUnreachable is a provider not answering at all (off, asleep, no route),
// rather than answering with an error.
func isUnreachable(err error) bool {
	var status *llm.HTTPError
	return !errors.As(err, &status) || status.StatusCode >= 500
}

func (s *Service) rest(baseURL string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.restingUntil == nil {
		s.restingUntil = map[string]time.Time{}
	}
	s.restingUntil[baseURL] = time.Now().Add(restFor)
}

func (s *Service) resting(baseURL string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return time.Now().Before(s.restingUntil[baseURL])
}

func cacheKey(voice, text string) string {
	sum := sha256.Sum256([]byte(format + "\x00" + voice + "\x00" + text))
	return hex.EncodeToString(sum[:])
}

func (s *Service) paths(key string) (audio, meta string) {
	dir := filepath.Join(s.dir(), key[:2])
	return filepath.Join(dir, key+".audio"), filepath.Join(dir, key+".json")
}

func (s *Service) cached(key string) (Said, bool) {
	audioPath, metaPath := s.paths(key)
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		return Said{}, false
	}
	var said Said
	if json.Unmarshal(raw, &said) != nil {
		return Said{}, false
	}
	if said.Audio, err = os.ReadFile(audioPath); err != nil {
		return Said{}, false
	}
	now := time.Now()
	_ = os.Chtimes(audioPath, now, now) // kept longer: it is used
	return said, true
}

// keep stores a paragraph; a failure only costs making it again.
func (s *Service) keep(key string, said Said) {
	audioPath, metaPath := s.paths(key)
	if err := os.MkdirAll(filepath.Dir(audioPath), 0o750); err != nil {
		return
	}
	meta, err := json.Marshal(said)
	if err != nil {
		return
	}
	if writeFile(audioPath, said.Audio) != nil || writeFile(metaPath, meta) != nil {
		_ = os.Remove(audioPath)
		_ = os.Remove(metaPath)
		return
	}
	s.prune()
}

func writeFile(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o640); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// prune drops the least recently used audio past cacheMaxBytes, at most
// once a minute: it walks the whole cache.
func (s *Service) prune() {
	s.mu.Lock()
	if time.Since(s.lastPrune) < time.Minute {
		s.mu.Unlock()
		return
	}
	s.lastPrune = time.Now()
	s.mu.Unlock()
	type entry struct {
		path string
		size int64
		at   time.Time
	}
	var entries []entry
	var total int64
	_ = filepath.WalkDir(s.dir(), func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".audio") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		entries = append(entries, entry{path, info.Size(), info.ModTime()})
		total += info.Size()
		return nil
	})
	if total <= cacheMaxBytes {
		return
	}
	// Audio of books being prepared stays until the phone has it.
	s.mu.Lock()
	pinned := s.pinned()
	s.mu.Unlock()
	sort.Slice(entries, func(i, j int) bool { return entries[i].at.Before(entries[j].at) })
	for _, e := range entries {
		if total <= cacheMaxBytes*9/10 {
			break
		}
		if pinned[strings.TrimSuffix(filepath.Base(e.path), ".audio")] {
			continue
		}
		_ = os.Remove(e.path)
		_ = os.Remove(strings.TrimSuffix(e.path, ".audio") + ".json")
		total -= e.size
	}
}
