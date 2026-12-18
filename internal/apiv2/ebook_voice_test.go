package apiv2

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	"github.com/Silo-Server/silo-server/internal/booksvoice"
	"github.com/Silo-Server/silo-server/internal/models"
)

type fakeBooksVoice struct {
	prepared []string
	forgot   bool
}

func (f *fakeBooksVoice) Voices(context.Context) (booksvoice.Voices, error) {
	return booksvoice.Voices{Available: true}, nil
}
func (f *fakeBooksVoice) Say(context.Context, string, string) (booksvoice.Said, error) {
	return booksvoice.Said{}, nil
}
func (f *fakeBooksVoice) Prepare(_ string, _ int, voice string, texts []string) (booksvoice.PrepareStatus, error) {
	f.prepared = texts
	return booksvoice.PrepareStatus{State: booksvoice.PrepareQueued, Voice: voice, Total: len(texts)}, nil
}
func (f *fakeBooksVoice) PrepareStatus(_ string, _ int, voice string) (booksvoice.PrepareStatus, error) {
	if f.prepared == nil {
		return booksvoice.PrepareStatus{}, booksvoice.ErrNotPrepared
	}
	return booksvoice.PrepareStatus{State: booksvoice.PrepareDone, Voice: voice, Done: len(f.prepared), Total: len(f.prepared)}, nil
}
func (f *fakeBooksVoice) Prepared(string, int, string, int, int) ([]booksvoice.PreparedClip, int, error) {
	return []booksvoice.PreparedClip{{Index: 0, Said: booksvoice.Said{Voice: "v", ContentType: "audio/aac", Audio: []byte("x")}}}, -1, nil
}
func (f *fakeBooksVoice) ForgetPrepared(string, int, string) { f.forgot = true }

func TestEbookVoicePrepareOnlyForABookTheProfileCanOpen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "Synthetic book.epub")
	if err := os.WriteFile(path, []byte("0123456789"), 0600); err != nil {
		t.Fatal(err)
	}
	access := &ebookFileAccess{}
	voice := &fakeBooksVoice{}
	deps := pilotDeps(nil, nil)
	deps.EbookFiles = handlers.NewEbookReaderHandler(&handlers.MediaFileAuthorizer{FileResolver: ebookFileResolver{file: &models.MediaFile{ID: 42, ContentID: "book", BaseType: "ebook", Container: "epub", FilePath: path}}, ItemAccess: access})
	deps.BooksVoice = voice
	downloads := &capabilityDownloads{enabled: true, permitted: true}
	deps.Downloads = downloads
	h := newTestHandler(t, deps)
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	base := Prefix + "/ebooks/book/voice/prepare"
	query := "?file_id=42&voice=v"

	rec := do(t, h, "GET", base+query, "", viewer)
	if rec.Code != 404 {
		t.Fatalf("not prepared: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, h, "POST", base, `{"file_id":42,"voice":"v","texts":["One.","Two."]}`, viewer)
	var status EbookVoicePrepareStatus
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &status) != nil || status.Total != 2 || status.State != "queued" {
		t.Fatalf("prepare: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, h, "GET", Prefix+"/ebooks/book/voice/prepared"+query, "", viewer)
	var page EbookVoicePrepared
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &page) != nil || len(page.Clips) != 1 || page.Next != -1 || string(page.Clips[0].Audio) != "x" {
		t.Fatalf("prepared: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(t, h, "DELETE", base+query, "", viewer)
	if rec.Code != 204 || !voice.forgot {
		t.Fatalf("forget: %d %s", rec.Code, rec.Body.String())
	}

	voice.prepared = nil
	for _, d := range []capabilityDownloads{{enabled: true}, {permitted: true}} {
		downloads.enabled, downloads.permitted = d.enabled, d.permitted
		for _, req := range []struct{ method, url, body string }{
			{"POST", base, `{"file_id":42,"voice":"v","texts":["One."]}`},
			{"GET", Prefix + "/ebooks/book/voice/prepared" + query, ""},
		} {
			if rec := do(t, h, req.method, req.url, req.body, viewer); rec.Code != 403 {
				t.Fatalf("downloads %+v: %s %s gave %d", d, req.method, req.url, rec.Code)
			}
		}
		if rec := do(t, h, "DELETE", base+query, "", viewer); rec.Code != 204 {
			t.Fatalf("downloads %+v: forgetting gave %d", d, rec.Code)
		}
	}
	if voice.prepared != nil {
		t.Fatal("an account that may not download had a book prepared")
	}
	downloads.enabled, downloads.permitted = true, true

	access.denied = true
	voice.prepared, voice.forgot = nil, false
	for _, req := range []struct{ method, url, body string }{
		{"POST", base, `{"file_id":42,"texts":["One."]}`},
		{"GET", base + query, ""},
		{"GET", Prefix + "/ebooks/book/voice/prepared" + query, ""},
		{"DELETE", base + query, ""},
	} {
		if rec := do(t, h, req.method, req.url, req.body, viewer); rec.Code != 404 {
			t.Fatalf("%s %s refused with %d", req.method, req.url, rec.Code)
		}
	}
	if voice.prepared != nil || voice.forgot {
		t.Fatal("a book the profile cannot open reached the voice")
	}
}
