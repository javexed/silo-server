package booksvoice

import (
	"errors"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Silo-Server/silo-server/internal/config"
)

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPrepareSaysEverySentenceInOrderAndKeepsThem(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "k", BaseURL: srv.URL}}})
	texts := []string{"One.", "Two.", "Three.", "One."}
	status, err := s.Prepare("book-1", 3, "bf_emma", texts)
	if err != nil || status.Total != 4 {
		t.Fatalf("prepare = %+v, %v", status, err)
	}
	waitFor(t, "done", func() bool {
		st, _ := s.PrepareStatus("book-1", 3, "bf_emma")
		return st.State == PrepareDone
	})
	if calls.Load() != 3 {
		t.Fatalf("made %d, want 3 (a repeated sentence is made once)", calls.Load())
	}
	clips, next, err := s.Prepared("book-1", 3, "bf_emma", 0, 3)
	if err != nil || len(clips) != 3 || next != 3 {
		t.Fatalf("page 1 = %d clips, next %d, %v", len(clips), next, err)
	}
	for i, clip := range clips {
		if clip.Index != i || string(clip.Said.Audio) != "bf_emma:"+texts[i] {
			t.Fatalf("clip %d = %d %q", i, clip.Index, clip.Said.Audio)
		}
	}
	clips, next, _ = s.Prepared("book-1", 3, "bf_emma", 3, 3)
	if len(clips) != 1 || clips[0].Index != 3 || next != -1 {
		t.Fatalf("page 2 = %+v, next %d", clips, next)
	}
	// Another voice is another book to prepare.
	if _, err := s.PrepareStatus("book-1", 3, "af_heart"); !errors.Is(err, ErrNotPrepared) {
		t.Fatalf("other voice: %v", err)
	}
}

func TestPrepareResumesAfterARestart(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	ra := config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "k", BaseURL: srv.URL}}}
	cfg := &config.Config{}
	cfg.AI.ReadAloud = ra
	dir := t.TempDir()
	first := &Service{Config: func() *config.Config { return cfg }, Dir: dir}
	// Written as a restart finds it: one sentence of two said.
	first.mu.Lock()
	first.loadJobs()
	job := &prepareJob{ID: jobID("b", 1, "af_heart"), ContentID: "b", FileID: 1, Voice: "af_heart", Texts: []string{"A.", "B."}, Said: []string{"af_heart", ""}, Created: time.Now(), Touched: time.Now()}
	first.saveJob(job)
	first.mu.Unlock()
	first.keep(cacheKey("af_heart", "A."), Said{Voice: "af_heart", Audio: []byte("kept")})

	second := &Service{Config: func() *config.Config { return cfg }, Dir: dir}
	status, err := second.PrepareStatus("b", 1, "af_heart")
	if err != nil || status.Done != 1 || status.Total != 2 {
		t.Fatalf("after restart = %+v, %v", status, err)
	}
	if _, err := second.Prepare("b", 1, "af_heart", []string{"A.", "B."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "done", func() bool {
		st, _ := second.PrepareStatus("b", 1, "af_heart")
		return st.State == PrepareDone
	})
	if calls.Load() != 1 {
		t.Fatalf("made %d, want only the one left", calls.Load())
	}
}

// A restart goes on by itself: no reader has to ask for the book again.
func TestPrepareGoesOnAfterARestartUnasked(t *testing.T) {
	for _, how := range []string{"at start", "when asked how far"} {
		t.Run(how, func(t *testing.T) {
			var calls atomic.Int32
			srv := kokoro(t, &calls, false)
			cfg := &config.Config{}
			cfg.AI.ReadAloud = config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "k", BaseURL: srv.URL}}}
			dir := t.TempDir()
			first := &Service{Config: func() *config.Config { return cfg }, Dir: dir}
			first.mu.Lock()
			first.loadJobs()
			first.saveJob(&prepareJob{ID: jobID("b", 1, "af_heart"), ContentID: "b", FileID: 1, Voice: "af_heart", Texts: []string{"A.", "B."}, Said: []string{"", ""}, Created: time.Now(), Touched: time.Now()})
			first.mu.Unlock()

			second := &Service{Config: func() *config.Config { return cfg }, Dir: dir}
			if how == "at start" {
				second.ResumePreparing()
			} else if _, err := second.PrepareStatus("b", 1, "af_heart"); err != nil {
				t.Fatal(err)
			}
			waitFor(t, "done", func() bool { return calls.Load() == 2 })
		})
	}
}

func TestPreparePausesOrFallsBackAsSet(t *testing.T) {
	var calls atomic.Int32
	down := kokoro(t, &calls, true)
	up := kokoro(t, &calls, false)
	providers := []config.ReadAloudProvider{{ID: "gpu", BaseURL: down.URL}, {ID: "cpu", BaseURL: up.URL, Fallback: true}}

	paused := service(t, config.ReadAloudConfig{Providers: providers, OfflineVoice: config.ReadAloudOfflinePrimaryPause})
	if _, err := paused.Prepare("b", 1, "chatterbox", []string{"Hi."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "waiting", func() bool {
		st, _ := paused.PrepareStatus("b", 1, "chatterbox")
		return st.State == PrepareWaiting
	})
	if calls.Load() != 0 {
		t.Fatal("the fallback said it while preparing waits for the primary")
	}

	filled := service(t, config.ReadAloudConfig{Providers: providers, OfflineVoice: config.ReadAloudOfflinePrimaryFallback})
	if _, err := filled.Prepare("b", 1, "chatterbox", []string{"Hi."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "done", func() bool {
		st, _ := filled.PrepareStatus("b", 1, "chatterbox")
		return st.State == PrepareDone
	})
	clips, _, _ := filled.Prepared("b", 1, "chatterbox", 0, 10)
	if len(clips) != 1 || clips[0].Said.Voice != "af_heart" {
		t.Fatalf("filled in = %+v", clips)
	}
}

func TestPreparedAudioIsNotPrunedUntilForgotten(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{ID: "k", BaseURL: srv.URL}}})
	if _, err := s.Prepare("b", 1, "af_heart", []string{"Kept."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "done", func() bool {
		st, _ := s.PrepareStatus("b", 1, "af_heart")
		return st.State == PrepareDone
	})
	s.keep(cacheKey("af_heart", "Loose."), Said{Voice: "af_heart", Audio: []byte("loose")})
	old := time.Now().Add(-time.Hour)
	for _, text := range []string{"Kept.", "Loose."} {
		audio, _ := s.paths(cacheKey("af_heart", text))
		_ = os.Chtimes(audio, old, old)
	}
	defer func(was int64) { cacheMaxBytes = was }(cacheMaxBytes)
	cacheMaxBytes = 1
	prune := func() {
		s.mu.Lock()
		s.lastPrune = time.Time{}
		s.mu.Unlock()
		s.prune()
	}
	prune()
	if _, ok := s.cached(cacheKey("af_heart", "Kept.")); !ok {
		t.Fatal("prepared audio was pruned")
	}
	if _, ok := s.cached(cacheKey("af_heart", "Loose.")); ok {
		t.Fatal("other audio was kept past the bound")
	}
	s.ForgetPrepared("b", 1, "af_heart")
	prune()
	if _, ok := s.cached(cacheKey("af_heart", "Kept.")); ok {
		t.Fatal("forgotten audio was kept past the bound")
	}
}

func TestPrepareWaitsForReaders(t *testing.T) {
	s := service(t, config.ReadAloudConfig{})
	s.liveStarted()
	s.mu.Lock()
	job, _, wait := s.nextToSay()
	s.mu.Unlock()
	if job != nil || wait <= 0 {
		t.Fatal("preparing went on while a reader was answered")
	}
	s.liveEnded()
	s.mu.Lock()
	_, _, wait = s.nextToSay()
	s.mu.Unlock()
	if wait <= 0 {
		t.Fatal("preparing did not leave a pause after a reader")
	}
}

func TestPrepareRefuses(t *testing.T) {
	var calls atomic.Int32
	srv := kokoro(t, &calls, false)
	if _, err := service(t, config.ReadAloudConfig{}).Prepare("b", 1, "", []string{"Hi."}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("no provider: %v", err)
	}
	s := service(t, config.ReadAloudConfig{Providers: []config.ReadAloudProvider{{BaseURL: srv.URL}}, Voices: []string{"bf_emma"}})
	for name, texts := range map[string][]string{"none": nil, "blank": {"Hi.", "  "}} {
		if _, err := s.Prepare("b", 1, "", texts); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if _, err := s.Prepare("b", 1, "af_heart", []string{"Hi."}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("voice not offered: %v", err)
	}
}

func TestPrepareUsesTheVoiceForDownloads(t *testing.T) {
	var live, prep atomic.Int32
	reading := kokoro(t, &live, false)
	downloads := kokoro(t, &prep, false)
	ra := config.ReadAloudConfig{
		Providers: []config.ReadAloudProvider{{ID: "cpu", BaseURL: reading.URL}},
		Prepare:   &config.ReadAloudProvider{ID: "gpu", BaseURL: downloads.URL},
	}
	s := service(t, ra)
	// A reader being answered does not hold it up: it is another server.
	s.liveStarted()
	defer s.liveEnded()
	if _, err := s.Prepare("b", 1, "bf_emma", []string{"Hi."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "done", func() bool {
		st, _ := s.PrepareStatus("b", 1, "bf_emma")
		return st.State == PrepareDone
	})
	if live.Load() != 0 || prep.Load() != 1 {
		t.Fatalf("reading voice said %d, voice for downloads %d", live.Load(), prep.Load())
	}
	// No voice chosen: its first (voices are listed sorted).
	clips, _, _ := s.Prepared("b", 1, "bf_emma", 0, 10)
	if len(clips) != 1 || clips[0].Said.Voice != "af_heart" {
		t.Fatalf("clips = %+v", clips)
	}

	ra.PrepareVoice = "bf_emma"
	chosen := service(t, ra)
	if _, err := chosen.Prepare("b", 1, "af_heart", []string{"Hi."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "done", func() bool {
		st, _ := chosen.PrepareStatus("b", 1, "af_heart")
		return st.State == PrepareDone
	})
	if clips, _, _ := chosen.Prepared("b", 1, "af_heart", 0, 10); len(clips) != 1 || clips[0].Said.Voice != "bf_emma" {
		t.Fatalf("chosen voice clips = %+v", clips)
	}
}

func TestPrepareWaitsForTheVoiceForDownloads(t *testing.T) {
	var live, prep atomic.Int32
	reading := kokoro(t, &live, false)
	off := kokoro(t, &prep, true)
	s := service(t, config.ReadAloudConfig{
		Providers:    []config.ReadAloudProvider{{ID: "cpu", BaseURL: reading.URL}},
		OfflineVoice: config.ReadAloudOfflinePrimaryFallback,
		Prepare:      &config.ReadAloudProvider{ID: "gpu", BaseURL: off.URL},
		PrepareVoice: "aiden",
	})
	if _, err := s.Prepare("b", 1, "af_heart", []string{"Hi."}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "waiting", func() bool {
		st, _ := s.PrepareStatus("b", 1, "af_heart")
		return st.State == PrepareWaiting
	})
	if live.Load() != 0 {
		t.Fatal("the reading voice said it while the voice for downloads was off")
	}
}
