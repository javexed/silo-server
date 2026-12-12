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
}

type EbookVoices struct {
	Available bool     `json:"available" doc:"Whether a read-aloud voice provider is set up; when false, readers use their device's voices."`
	Voices    []string `json:"voices" doc:"The voices offered to readers."`
	Default   string   `json:"default_voice,omitempty" doc:"The voice used when a reader has chosen none."`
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
	return &EbookVoicesOutput{CacheControl: "private, no-store", Body: EbookVoices{Available: voices.Available, Voices: nonNilStrings(voices.Voices), Default: voices.Default}}, nil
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
	words := make([]EbookVoiceWord, len(said.Words))
	for i, word := range said.Words {
		words[i] = EbookVoiceWord{Text: word.Text, Start: word.Start, End: word.End}
	}
	return &EbookVoiceOutput{CacheControl: "private, max-age=86400", Body: EbookVoiceSaid{Voice: said.Voice, ContentType: said.ContentType, Audio: said.Audio, Duration: said.Duration, Words: words}}, nil
}
