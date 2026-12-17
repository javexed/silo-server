package booksvoice

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/Silo-Server/silo-server/internal/config"
)

// Preparing: a book's sentences said ahead of time, in the background, so a
// phone can keep them and listen with no connection. One book is voiced at a
// time, in the order given, and its audio is kept (not pruned) until the
// phone forgets it or keepPrepared passes without it being asked about.

const (
	// MaxPrepareTexts bounds a book's sentences.
	MaxPrepareTexts = 100_000
	// keepPrepared is how long a book's audio is kept after it was last asked about.
	keepPrepared = 7 * 24 * time.Hour
	// liveQuiet is how long preparing waits after a reader was answered: a
	// listener never waits on the background.
	liveQuiet = 3 * time.Second
	// waitForVoice is how long preparing rests when its voice cannot be reached.
	waitForVoice = time.Minute
	// saveEvery bounds the progress lost to a restart.
	saveEvery = 10 * time.Second
)

// ErrNotPrepared means no book is being prepared with that voice.
var ErrNotPrepared = errors.New("this book is not being prepared")

// PrepareState is how a book's preparing goes.
type PrepareState string

const (
	PrepareQueued    PrepareState = "queued"
	PreparePreparing PrepareState = "preparing"
	// PrepareWaiting means the voice cannot be reached; preparing resumes when it can.
	PrepareWaiting PrepareState = "waiting"
	PrepareDone    PrepareState = "done"
)

// PrepareStatus is a book's preparing, as told to the phone.
type PrepareStatus struct {
	State PrepareState
	Voice string
	Done  int
	Total int
}

// PreparedClip is one sentence said, by its place in the book's list.
type PreparedClip struct {
	Index int
	Said  Said
}

// prepareJob is one book's sentences and which are said, kept on disk so a
// restart goes on where it was.
type prepareJob struct {
	ID        string    `json:"id"`
	ContentID string    `json:"content_id"`
	FileID    int       `json:"file_id"`
	Voice     string    `json:"voice"`
	Texts     []string  `json:"texts"`
	Said      []string  `json:"said"` // the voice each was said in; "" while not yet
	Created   time.Time `json:"created"`
	Touched   time.Time `json:"touched"`

	done    int
	waiting bool
	saved   time.Time
}

func jobID(contentID string, fileID int, voice string) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%d\x00%s", contentID, fileID, voice)))
	return hex.EncodeToString(sum[:16])
}

func (j *prepareJob) status() PrepareStatus {
	state := PrepareQueued
	switch {
	case j.done == len(j.Texts):
		state = PrepareDone
	case j.waiting:
		state = PrepareWaiting
	case j.done > 0:
		state = PreparePreparing
	}
	return PrepareStatus{State: state, Voice: j.Voice, Done: j.done, Total: len(j.Texts)}
}

type preparer struct {
	once   sync.Once
	wake   chan struct{}
	jobs   map[string]*prepareJob
	live   int
	lastAt time.Time
}

func (s *Service) prepareDir() string { return filepath.Join(s.dir(), "prepare") }

// loadJobs reads the books being prepared, once; s.mu is held.
func (s *Service) loadJobs() {
	if s.prep.jobs != nil {
		return
	}
	s.prep.jobs = map[string]*prepareJob{}
	entries, _ := os.ReadDir(s.prepareDir())
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.prepareDir(), entry.Name()))
		if err != nil {
			continue
		}
		var job prepareJob
		if json.Unmarshal(raw, &job) != nil || job.ID == "" || len(job.Said) != len(job.Texts) {
			continue
		}
		for _, voice := range job.Said {
			if voice != "" {
				job.done++
			}
		}
		s.prep.jobs[job.ID] = &job
	}
}

// saveJob writes a job; s.mu is held. A failure only costs progress.
func (s *Service) saveJob(job *prepareJob) {
	job.saved = time.Now()
	raw, err := json.Marshal(job)
	if err != nil {
		return
	}
	if os.MkdirAll(s.prepareDir(), 0o750) == nil {
		_ = writeFile(filepath.Join(s.prepareDir(), job.ID+".json"), raw)
	}
}

func (s *Service) startPreparing() {
	s.prep.once.Do(func() {
		s.prep.wake = make(chan struct{}, 1)
		go s.prepareLoop(context.Background())
	})
	select {
	case s.prep.wake <- struct{}{}:
	default:
	}
}

// Prepare starts voicing a book's sentences, or tells how far it is when it
// was started with the same sentences; new sentences start it again, keeping
// those already said.
func (s *Service) Prepare(contentID string, fileID int, voice string, texts []string) (PrepareStatus, error) {
	ra := s.readAloud()
	if len(ra.Providers) == 0 {
		return PrepareStatus{}, ErrUnavailable
	}
	voice = strings.TrimSpace(voice)
	if voice == "" {
		voice = defaultVoice(ra, ra.Voices)
	}
	if len(ra.Voices) > 0 && !slices.Contains(ra.Voices, voice) {
		return PrepareStatus{}, fmt.Errorf("%w: voice %q is not offered", ErrInvalid, voice)
	}
	if len(voice) > 80 || strings.ContainsAny(voice, "/\\\n") {
		return PrepareStatus{}, fmt.Errorf("%w: voice name", ErrInvalid)
	}
	if len(texts) == 0 || len(texts) > MaxPrepareTexts {
		return PrepareStatus{}, fmt.Errorf("%w: 1 to %d sentences", ErrInvalid, MaxPrepareTexts)
	}
	clean := make([]string, len(texts))
	for i, text := range texts {
		clean[i] = strings.TrimSpace(text)
		if clean[i] == "" || utf8.RuneCountInString(clean[i]) > MaxTextRunes {
			return PrepareStatus{}, fmt.Errorf("%w: sentence %d must be 1 to %d characters", ErrInvalid, i, MaxTextRunes)
		}
	}

	id := jobID(contentID, fileID, voice)
	now := time.Now()
	s.mu.Lock()
	s.loadJobs()
	job := s.prep.jobs[id]
	if job == nil || !slices.Equal(job.Texts, clean) {
		next := &prepareJob{ID: id, ContentID: contentID, FileID: fileID, Voice: voice, Texts: clean, Said: make([]string, len(clean)), Created: now}
		if job != nil {
			// Sentences already said keep their audio.
			said := map[string]string{}
			for i, text := range job.Texts {
				if job.Said[i] != "" {
					said[text] = job.Said[i]
				}
			}
			for i, text := range clean {
				if v := said[text]; v != "" {
					next.Said[i] = v
					next.done++
				}
			}
		}
		job = next
		s.prep.jobs[id] = job
	}
	job.Touched = now
	s.saveJob(job)
	status := job.status()
	s.mu.Unlock()
	s.startPreparing()
	return status, nil
}

// PrepareStatus tells how far a book's preparing is.
func (s *Service) PrepareStatus(contentID string, fileID int, voice string) (PrepareStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job := s.jobFor(contentID, fileID, voice)
	if job == nil {
		return PrepareStatus{}, ErrNotPrepared
	}
	s.touch(job)
	return job.status(), nil
}

// Prepared returns the sentences said, from index from on, at most limit,
// and the index to ask from next (-1 when no sentence after is said yet).
func (s *Service) Prepared(contentID string, fileID int, voice string, from, limit int) ([]PreparedClip, int, error) {
	s.mu.Lock()
	job := s.jobFor(contentID, fileID, voice)
	if job == nil {
		s.mu.Unlock()
		return nil, -1, ErrNotPrepared
	}
	s.touch(job)
	type want struct {
		index       int
		voice, text string
	}
	var wanted []want
	next := -1
	for i := max(from, 0); i < len(job.Texts); i++ {
		if job.Said[i] == "" {
			continue
		}
		if len(wanted) == limit {
			next = i
			break
		}
		wanted = append(wanted, want{i, job.Said[i], job.Texts[i]})
	}
	s.mu.Unlock()

	clips := make([]PreparedClip, 0, len(wanted))
	for _, w := range wanted {
		said, ok := s.cached(cacheKey(w.voice, w.text))
		if !ok {
			// Lost from the cache (removed by hand): said again.
			s.mu.Lock()
			if current := s.prep.jobs[jobID(contentID, fileID, voice)]; current != nil && w.index < len(current.Said) && current.Said[w.index] != "" {
				current.Said[w.index] = ""
				current.done--
				s.saveJob(current)
			}
			s.mu.Unlock()
			s.startPreparing()
			continue
		}
		clips = append(clips, PreparedClip{Index: w.index, Said: said})
	}
	return clips, next, nil
}

// ForgetPrepared stops preparing a book and lets its audio be pruned.
func (s *Service) ForgetPrepared(contentID string, fileID int, voice string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if job := s.jobFor(contentID, fileID, voice); job != nil {
		s.dropJob(job)
	}
}

// jobFor finds a job, dropping it when it was not asked about for too long; s.mu is held.
// A job not yet done wakes the preparing, in case nothing has since a restart.
func (s *Service) jobFor(contentID string, fileID int, voice string) *prepareJob {
	s.loadJobs()
	job := s.prep.jobs[jobID(contentID, fileID, strings.TrimSpace(voice))]
	if job != nil && time.Since(job.Touched) > keepPrepared {
		s.dropJob(job)
		return nil
	}
	if job != nil && job.done < len(job.Texts) {
		s.startPreparing()
	}
	return job
}

// ResumePreparing goes on with the books a restart stopped part-way. Jobs
// are kept on disk, but preparing otherwise starts only when a reader asks
// for a book again.
func (s *Service) ResumePreparing() {
	s.mu.Lock()
	s.loadJobs()
	unfinished := false
	for _, job := range s.prep.jobs {
		if job.done < len(job.Texts) {
			unfinished = true
			break
		}
	}
	s.mu.Unlock()
	if unfinished {
		s.startPreparing()
	}
}

func (s *Service) touch(job *prepareJob) {
	job.Touched = time.Now()
	if time.Since(job.saved) > time.Hour {
		s.saveJob(job)
	}
}

func (s *Service) dropJob(job *prepareJob) {
	delete(s.prep.jobs, job.ID)
	_ = os.Remove(filepath.Join(s.prepareDir(), job.ID+".json"))
}

// pinned is the audio kept for books being prepared; s.mu is held.
func (s *Service) pinned() map[string]bool {
	s.loadJobs()
	keys := map[string]bool{}
	for _, job := range s.prep.jobs {
		if time.Since(job.Touched) > keepPrepared {
			s.dropJob(job)
			continue
		}
		for i, voice := range job.Said {
			if voice != "" {
				keys[cacheKey(voice, job.Texts[i])] = true
			}
		}
	}
	return keys
}

// liveStarted and liveEnded mark a reader being answered.
func (s *Service) liveStarted() {
	s.mu.Lock()
	s.prep.live++
	s.mu.Unlock()
}

func (s *Service) liveEnded() {
	s.mu.Lock()
	s.prep.live--
	s.prep.lastAt = time.Now()
	s.mu.Unlock()
}

// nextToSay picks the oldest book with sentences left and its next one,
// once no reader is being answered (unless downloads have a voice of their
// own); s.mu is held.
func (s *Service) nextToSay() (job *prepareJob, index int, wait time.Duration) {
	// A voice of its own for downloads leaves the readers' voice alone.
	if s.readAloud().Prepare == nil {
		if s.prep.live > 0 {
			return nil, 0, 500 * time.Millisecond
		}
		if quiet := liveQuiet - time.Since(s.prep.lastAt); quiet > 0 {
			return nil, 0, quiet
		}
	}
	s.loadJobs()
	for _, candidate := range s.prep.jobs {
		if candidate.done == len(candidate.Texts) {
			continue
		}
		if job == nil || candidate.Created.Before(job.Created) {
			job = candidate
		}
	}
	if job == nil {
		return nil, 0, -1
	}
	return job, slices.Index(job.Said, ""), 0
}

func (s *Service) prepareLoop(ctx context.Context) {
	for {
		s.mu.Lock()
		job, index, wait := s.nextToSay()
		var voice, text string
		if job != nil {
			voice, text = job.Voice, job.Texts[index]
		}
		s.mu.Unlock()
		if job == nil {
			var timer <-chan time.Time
			if wait >= 0 {
				timer = time.After(wait)
			}
			select {
			case <-s.prep.wake:
			case <-timer:
			}
			continue
		}

		said, err := s.sayPrepared(ctx, voice, text)
		s.mu.Lock()
		current := s.prep.jobs[job.ID]
		if err != nil {
			if current != nil {
				current.waiting = true
			}
			s.mu.Unlock()
			slog.Info("read-aloud: preparing waits for the voice", "content_id", job.ContentID, "error", err)
			select {
			case <-s.prep.wake:
			case <-time.After(waitForVoice):
			}
			continue
		}
		// The job may have been replaced or forgotten meanwhile.
		if current != nil && index < len(current.Texts) && current.Texts[index] == text && current.Said[index] == "" {
			current.Said[index] = said
			current.done++
			current.waiting = false
			if current.done == len(current.Texts) || time.Since(current.saved) > saveEvery {
				s.saveJob(current)
			}
		}
		s.mu.Unlock()
	}
}

// sayPrepared says one sentence with the providers the setting allows and
// returns the voice it was said in.
func (s *Service) sayPrepared(ctx context.Context, voice, text string) (string, error) {
	ra := s.readAloud()
	if ra.Prepare != nil {
		// The voice for downloads says every book, in its own voice; when it
		// cannot be reached, preparing waits for it.
		voice = s.prepareVoice(ctx, *ra.Prepare, ra.PrepareVoice, voice)
		return s.sayWith(ctx, []config.ReadAloudProvider{*ra.Prepare}, voice, text)
	}
	var providers []config.ReadAloudProvider
	switch ra.OfflineVoice {
	case config.ReadAloudOfflineFallback:
		for _, p := range ra.Providers {
			if p.Fallback {
				providers = append(providers, p)
			}
		}
	case config.ReadAloudOfflinePrimaryFallback:
		providers = ra.Providers
	default:
		for _, p := range ra.Providers {
			if !p.Fallback {
				providers = append(providers, p)
			}
		}
	}
	if len(providers) == 0 {
		// The setting names a provider that is not set up: the ones that are.
		providers = ra.Providers
	}
	return s.sayWith(ctx, providers, voice, text)
}

func (s *Service) sayWith(ctx context.Context, providers []config.ReadAloudProvider, voice, text string) (string, error) {
	if len(providers) == 0 {
		return "", ErrUnavailable
	}
	if _, ok := s.cached(cacheKey(voice, text)); ok {
		return voice, nil
	}
	said, err := s.make(ctx, providers, voice, text, cacheKey(voice, text))
	if err != nil {
		return "", err
	}
	return said.Voice, nil
}

// prepareVoice is the voice the voice for downloads says a book in: the one
// chosen, else its first, else (it lists none) the one the reader asked for.
func (s *Service) prepareVoice(ctx context.Context, provider config.ReadAloudProvider, chosen, asked string) string {
	if chosen != "" {
		return chosen
	}
	if listed, err := s.providerVoices(ctx, provider); err == nil && len(listed) > 0 {
		return listed[0]
	}
	return asked
}
