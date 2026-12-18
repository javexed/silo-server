package apiv2

import (
	"context"
	"errors"
	"net/http"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	"github.com/Silo-Server/silo-server/internal/booksvoice"
)

// BooksVoiceService is Silo Books' read-aloud voice (internal/booksvoice).
type BooksVoiceService interface {
	Voices(context.Context) (booksvoice.Voices, error)
	Say(ctx context.Context, voice, text string) (booksvoice.Said, error)
	Prepare(contentID string, fileID int, voice string, texts []string) (booksvoice.PrepareStatus, error)
	PrepareStatus(contentID string, fileID int, voice string) (booksvoice.PrepareStatus, error)
	Prepared(contentID string, fileID int, voice string, from, limit int) ([]booksvoice.PreparedClip, int, error)
	ForgetPrepared(contentID string, fileID int, voice string)
}

type EbookVoices struct {
	Available bool     `json:"available" doc:"Whether a read-aloud voice provider is set up; when false, readers use their device's voices."`
	Voices    []string `json:"voices" doc:"The voices offered to readers."`
	Default   string   `json:"default_voice,omitempty" doc:"The voice used when a reader has chosen none."`
	// WithDownloads is ai.read_aloud_download_voice.
	WithDownloads bool `json:"with_downloads" doc:"Whether a book downloaded for offline reading gets its voice too."`
}
type EbookVoicesOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         EbookVoices
}

type EbookVoiceWord struct {
	Text  string  `json:"text"`
	Start float64 `json:"start" doc:"Seconds from the start of the audio."`
	End   float64 `json:"end"`
}
type EbookVoiceInput struct {
	ContentID string `path:"content_id" minLength:"1"`
	Body      struct {
		FileID int    `json:"file_id" minimum:"1" doc:"The ebook file read; the profile must be able to read it."`
		Voice  string `json:"voice,omitempty" maxLength:"80" doc:"One of the offered voices; the default when omitted."`
		Text   string `json:"text" minLength:"1" maxLength:"16000" doc:"One paragraph of the book, at most 4000 characters."`
	}
}
type EbookVoiceSaid struct {
	Voice       string           `json:"voice"`
	ContentType string           `json:"content_type" doc:"The audio's media type, such as audio/aac."`
	Audio       []byte           `json:"audio" doc:"The audio, base64."`
	Duration    float64          `json:"duration" doc:"Seconds, from the word times; 0 when the provider tells none."`
	Words       []EbookVoiceWord `json:"words" doc:"Each word said with its times; empty when the provider tells none (readers then follow sentences)."`
}
type EbookVoiceOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         EbookVoiceSaid
}

func registerEbookVoice(reg *Registry) {
	Register(reg, Operation{Operation: humaOp(http.MethodGet, Prefix+"/ebooks/voices", "listEbookVoices", "ebooks", "The read-aloud voices offered to readers, when a voice provider is set up."), Class: ClassProfileScoped, ServiceBacked: true}, reg.listEbookVoices)
	Register(reg, Operation{Operation: humaOp(http.MethodPost, Prefix+"/ebooks/{content_id}/voice/prepare", "prepareEbookVoice", "ebooks", "Starts saying an ebook's sentences in the background, so a device can keep the audio and listen with no connection. Sending the same sentences again tells how far it is; the audio is kept until forgotten or 7 days without being asked about."), Class: ClassProfileScoped, ServiceBacked: true, RetrySafety: RetrySafetyCoalescing, MaxBodyBytes: 32 << 20}, reg.prepareEbookVoice)
	Register(reg, Operation{Operation: humaOp(http.MethodGet, Prefix+"/ebooks/{content_id}/voice/prepare", "getEbookVoicePrepare", "ebooks", "How far an ebook's sentences are said for listening offline."), Class: ClassProfileScoped, ServiceBacked: true}, reg.getEbookVoicePrepare)
	Register(reg, Operation{Operation: humaOp(http.MethodGet, Prefix+"/ebooks/{content_id}/voice/prepared", "listEbookVoicePrepared", "ebooks", "The sentences said so far for listening offline, with their audio and word times, a page at a time."), Class: ClassProfileScoped, ServiceBacked: true}, reg.listEbookVoicePrepared)
	Register(reg, Operation{Operation: humaOp(http.MethodDelete, Prefix+"/ebooks/{content_id}/voice/prepare", "forgetEbookVoicePrepare", "ebooks", "Stops preparing an ebook for listening offline and lets its audio go."), Class: ClassProfileScoped, ServiceBacked: true, RetrySafety: RetrySafetyNaturalIdempotent}, reg.forgetEbookVoicePrepare)
	Register(reg, Operation{Operation: humaOp(http.MethodPost, Prefix+"/ebooks/{content_id}/voice", "sayEbookText", "ebooks", "A paragraph of an ebook the profile can read, said by the read-aloud voice, with each word's times. The same paragraph and voice are made once and kept."), Class: ClassProfileScoped, ServiceBacked: true, RetrySafety: RetrySafetyNaturalIdempotent, MaxBodyBytes: 64 << 10}, reg.sayEbookText)
}

func (reg *Registry) listEbookVoices(ctx context.Context, _ *struct{}) (*EbookVoicesOutput, error) {
	if reg.deps.BooksVoice == nil {
		return &EbookVoicesOutput{CacheControl: "private, no-store", Body: EbookVoices{Voices: []string{}}}, nil
	}
	voices, err := reg.deps.BooksVoice.Voices(ctx)
	if err != nil {
		return nil, serviceProblem(err)
	}
	return &EbookVoicesOutput{CacheControl: "private, no-store", Body: EbookVoices{Available: voices.Available, Voices: nonNilStrings(voices.Voices), Default: voices.Default, WithDownloads: voices.WithDownloads}}, nil
}

func (reg *Registry) sayEbookText(ctx context.Context, in *EbookVoiceInput) (*EbookVoiceOutput, error) {
	if reg.deps.BooksVoice == nil || reg.deps.EbookFiles == nil {
		return nil, unavailable("read-aloud voice")
	}
	// The text is said only for a book the profile can open.
	if _, err := reg.deps.EbookFiles.ResolveReaderFile(ctx, in.ContentID, in.Body.FileID, handlers.AccessFilterFromContext(ctx, "")); err != nil {
		return nil, ebookProblem(err)
	}
	said, err := reg.deps.BooksVoice.Say(ctx, in.Body.Voice, in.Body.Text)
	switch {
	case errors.Is(err, booksvoice.ErrUnavailable):
		return nil, unavailable("read-aloud voice")
	case errors.Is(err, booksvoice.ErrInvalid):
		return nil, NewProblem(TypeValidationFailed, err.Error())
	case errors.Is(err, booksvoice.ErrProvider):
		return nil, NewProblem(TypeDependencyUnavailable, "The read-aloud voice did not answer.").WithRetryAfter(10)
	case err != nil:
		return nil, serviceProblem(err)
	}
	return &EbookVoiceOutput{CacheControl: "private, max-age=86400", Body: saidBody(said)}, nil
}

func saidBody(said booksvoice.Said) EbookVoiceSaid {
	words := make([]EbookVoiceWord, len(said.Words))
	for i, word := range said.Words {
		words[i] = EbookVoiceWord{Text: word.Text, Start: word.Start, End: word.End}
	}
	return EbookVoiceSaid{Voice: said.Voice, ContentType: said.ContentType, Audio: said.Audio, Duration: said.Duration, Words: words}
}

type EbookVoicePrepareInput struct {
	ContentID string `path:"content_id" minLength:"1"`
	Body      struct {
		FileID int      `json:"file_id" minimum:"1" doc:"The ebook file read; the profile must be able to read it."`
		Voice  string   `json:"voice,omitempty" maxLength:"80" doc:"One of the offered voices; the default when omitted."`
		Texts  []string `json:"texts" minItems:"1" maxItems:"100000" doc:"The book's sentences in reading order, as the reader splits them, each at most 4000 characters."`
	}
}
type EbookVoicePrepareQuery struct {
	ContentID string `path:"content_id" minLength:"1"`
	FileID    int    `query:"file_id" minimum:"1" required:"true"`
	Voice     string `query:"voice" maxLength:"80" required:"true" doc:"The voice the book is prepared in, as the prepare status names it."`
}
type EbookVoicePrepareStatus struct {
	State string `json:"state" enum:"queued,preparing,waiting,done" doc:"waiting: the voice cannot be reached; preparing goes on when it can."`
	Voice string `json:"voice"`
	Done  int    `json:"done" doc:"Sentences said."`
	Total int    `json:"total"`
}
type EbookVoicePrepareOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         EbookVoicePrepareStatus
}
type EbookVoicePreparedInput struct {
	EbookVoicePrepareQuery
	From  int `query:"from" minimum:"0" doc:"The first sentence's index to return."`
	Limit int `query:"limit" minimum:"1" maximum:"100" default:"40"`
}
type EbookVoicePreparedClip struct {
	Index int `json:"index" doc:"The sentence's place in the list sent to prepare."`
	EbookVoiceSaid
}
type EbookVoicePrepared struct {
	Clips []EbookVoicePreparedClip `json:"clips"`
	Next  int                      `json:"next" doc:"The index to ask from next; -1 when no later sentence is said yet."`
}
type EbookVoicePreparedOutput struct {
	CacheControl string `header:"Cache-Control"`
	Body         EbookVoicePrepared
}

func prepareProblem(err error) error {
	switch {
	case errors.Is(err, booksvoice.ErrUnavailable):
		return unavailable("read-aloud voice")
	case errors.Is(err, booksvoice.ErrInvalid):
		return NewProblem(TypeValidationFailed, err.Error())
	case errors.Is(err, booksvoice.ErrNotPrepared):
		return NewProblem(TypeNotFound, "This book is not being prepared to listen offline.")
	}
	return serviceProblem(err)
}

func prepareStatusBody(status booksvoice.PrepareStatus) EbookVoicePrepareStatus {
	return EbookVoicePrepareStatus{State: string(status.State), Voice: status.Voice, Done: status.Done, Total: status.Total}
}

// readableBook refuses a book the profile cannot open.
func (reg *Registry) readableBook(ctx context.Context, contentID string, fileID int) error {
	if reg.deps.BooksVoice == nil || reg.deps.EbookFiles == nil {
		return unavailable("read-aloud voice")
	}
	if _, err := reg.deps.EbookFiles.ResolveReaderFile(ctx, contentID, fileID, handlers.AccessFilterFromContext(ctx, "")); err != nil {
		return ebookProblem(err)
	}
	return nil
}

// mayKeepVoice refuses an account that may not download: a book's voice
// prepared ahead is a download, and it is kept on the device. Asking how far
// it is and letting it go stay open, so a device can still clean up.
func (reg *Registry) mayKeepVoice(ctx context.Context) error {
	notAllowed := NewProblem(TypePermissionDenied, "Downloads are not allowed.")
	if reg.deps.Downloads == nil {
		return notAllowed
	}
	user, _, p := viewerIdentity(ctx)
	if p != nil {
		return p
	}
	view, err := reg.deps.Downloads.Capability(ctx, user)
	if err != nil {
		return downloadProblem(err)
	}
	if !view.Enabled || !view.DownloadAllowed || !demoAllows(ctx, reg.deps.DemoSettings) {
		return notAllowed
	}
	return nil
}

func (reg *Registry) prepareEbookVoice(ctx context.Context, in *EbookVoicePrepareInput) (*EbookVoicePrepareOutput, error) {
	if err := reg.readableBook(ctx, in.ContentID, in.Body.FileID); err != nil {
		return nil, err
	}
	if err := reg.mayKeepVoice(ctx); err != nil {
		return nil, err
	}
	status, err := reg.deps.BooksVoice.Prepare(in.ContentID, in.Body.FileID, in.Body.Voice, in.Body.Texts)
	if err != nil {
		return nil, prepareProblem(err)
	}
	return &EbookVoicePrepareOutput{CacheControl: "private, no-store", Body: prepareStatusBody(status)}, nil
}

func (reg *Registry) getEbookVoicePrepare(ctx context.Context, in *EbookVoicePrepareQuery) (*EbookVoicePrepareOutput, error) {
	if err := reg.readableBook(ctx, in.ContentID, in.FileID); err != nil {
		return nil, err
	}
	status, err := reg.deps.BooksVoice.PrepareStatus(in.ContentID, in.FileID, in.Voice)
	if err != nil {
		return nil, prepareProblem(err)
	}
	return &EbookVoicePrepareOutput{CacheControl: "private, no-store", Body: prepareStatusBody(status)}, nil
}

func (reg *Registry) listEbookVoicePrepared(ctx context.Context, in *EbookVoicePreparedInput) (*EbookVoicePreparedOutput, error) {
	if err := reg.readableBook(ctx, in.ContentID, in.FileID); err != nil {
		return nil, err
	}
	if err := reg.mayKeepVoice(ctx); err != nil {
		return nil, err
	}
	clips, next, err := reg.deps.BooksVoice.Prepared(in.ContentID, in.FileID, in.Voice, in.From, in.Limit)
	if err != nil {
		return nil, prepareProblem(err)
	}
	body := EbookVoicePrepared{Clips: make([]EbookVoicePreparedClip, len(clips)), Next: next}
	for i, clip := range clips {
		body.Clips[i] = EbookVoicePreparedClip{Index: clip.Index, EbookVoiceSaid: saidBody(clip.Said)}
	}
	return &EbookVoicePreparedOutput{CacheControl: "private, no-store", Body: body}, nil
}

func (reg *Registry) forgetEbookVoicePrepare(ctx context.Context, in *EbookVoicePrepareQuery) (*struct{}, error) {
	if err := reg.readableBook(ctx, in.ContentID, in.FileID); err != nil {
		return nil, err
	}
	reg.deps.BooksVoice.ForgetPrepared(in.ContentID, in.FileID, in.Voice)
	return nil, nil
}
