package apiv2

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"

	"github.com/Silo-Server/silo-server/internal/visualizerpacks"
)

// fakeVisualizerPacks is a pack library of one uploaded pack and one that
// ships with the server.
type fakeVisualizerPacks struct {
	storage   bool
	installed []byte
	enabled   map[string]bool
	deleted   []string
	err       error
}

func fakePack(id string, builtin, enabled bool) visualizerpacks.Installed {
	return visualizerpacks.Installed{
		Manifest: visualizerpacks.Manifest{Format: visualizerpacks.Format, ID: id, Name: "Pack " + id, Version: "1.0.0", Entry: "index.html", Needs: []string{"2d"}, Tier: "light", FrameRate: 60, QualityLevels: 1},
		Digest:   "digest-of-" + id, Builtin: builtin, Enabled: enabled, Bytes: 10,
	}
}

func (f *fakeVisualizerPacks) HasStorage() bool { return f.storage }

func (f *fakeVisualizerPacks) List(_ context.Context, enabledOnly bool) ([]visualizerpacks.Installed, error) {
	out := []visualizerpacks.Installed{fakePack("bars", true, true)}
	if !enabledOnly || f.enabled["rays"] {
		out = append(out, fakePack("rays", false, f.enabled["rays"]))
	}
	return out, f.err
}

func (f *fakeVisualizerPacks) Install(_ context.Context, data []byte) (visualizerpacks.Installed, error) {
	if f.err != nil {
		return visualizerpacks.Installed{}, f.err
	}
	f.installed = data
	return fakePack("rays", false, true), nil
}

func (f *fakeVisualizerPacks) SetEnabled(_ context.Context, id string, enabled bool) (visualizerpacks.Installed, error) {
	switch id {
	case "bars":
		return visualizerpacks.Installed{}, visualizerpacks.ErrBuiltin
	case "rays":
		f.enabled[id] = enabled
		return fakePack(id, false, enabled), nil
	}
	return visualizerpacks.Installed{}, visualizerpacks.ErrNotFound
}

func (f *fakeVisualizerPacks) Delete(_ context.Context, id string) error {
	switch id {
	case "bars":
		return visualizerpacks.ErrBuiltin
	case "rays":
		f.deleted = append(f.deleted, id)
		return nil
	}
	return visualizerpacks.ErrNotFound
}

func (f *fakeVisualizerPacks) Frame(_ context.Context, id string) (visualizerpacks.Built, error) {
	if id != "bars" && (id != "rays" || !f.enabled["rays"]) {
		return visualizerpacks.Built{}, visualizerpacks.ErrNotFound
	}
	return visualizerpacks.Built{Document: []byte("<!doctype html><html><head><script>var pack = '" + id + "'</script></head></html>"), Digest: "digest-of-" + id}, nil
}

func packUpload(t *testing.T, field string, data []byte) (string, string) {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile(field, "pack.zip")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	return body.String(), form.FormDataContentType()
}

func TestMusicVisualizerPackAdministration(t *testing.T) {
	f := &fakeVisualizerPacks{storage: true, enabled: map[string]bool{"rays": true}}
	deps := pilotDeps(nil, nil)
	deps.MusicVisualizerPacks = f
	h := NewHandler(deps)
	admin := Prefix + "/admin/music-visualizer-packs"

	// Only an administrator reads or changes the library.
	for _, call := range [][2]string{{"GET", admin}, {"POST", admin}, {"PATCH", admin + "/rays"}, {"DELETE", admin + "/rays"}} {
		requireProblem(t, do(t, h, call[0], call[1], "", nil), TypeAuthenticationRequired)
		requireProblem(t, do(t, h, call[0], call[1], "", bearer(memberToken)), TypePermissionDenied)
	}
	if f.installed != nil || len(f.deleted) != 0 {
		t.Fatal("an unauthorized request reached the library")
	}

	rec := do(t, h, "GET", admin, "", bearer(adminToken))
	var list AdminMusicVisualizerPackList
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || rec.Code != 200 {
		t.Fatal(rec.Code, rec.Body.String(), err)
	}
	if len(list.Packs) != 2 || !list.Packs[0].Builtin || list.Packs[1].ID != "rays" || !list.UploadsAvailable || list.MaxUploadBytes != visualizerpacks.MaxArchiveBytes {
		t.Fatalf("admin list = %+v", list)
	}
	if got := list.Packs[1].FrameURL; got != Prefix+"/catalog/music-visualizer-packs/rays/frame" {
		t.Fatalf("frame_url = %q", got)
	}

	body, contentType := packUpload(t, "file", []byte("zip bytes"))
	rec = do(t, h, "POST", admin, body, with(bearer(adminToken), "Content-Type", contentType))
	if rec.Code != http.StatusCreated || string(f.installed) != "zip bytes" || rec.Header().Get("Location") != admin+"/rays" {
		t.Fatal(rec.Code, rec.Body.String(), rec.Header())
	}
	// What the library refuses comes back as it said it, per kind.
	f.err = &visualizerpacks.InvalidError{Field: "../evil.js", Detail: "is not a path inside the pack"}
	refused := requireProblem(t, do(t, h, "POST", admin, body, with(bearer(adminToken), "Content-Type", contentType)), TypeValidationFailed)
	if len(refused.Errors) != 1 || !strings.Contains(refused.Errors[0].Detail, "../evil.js: is not a path inside the pack") {
		t.Fatalf("refusal = %+v", refused)
	}
	f.err = visualizerpacks.ErrArchiveTooLarge
	requireProblem(t, do(t, h, "POST", admin, body, with(bearer(adminToken), "Content-Type", contentType)), TypePayloadTooLarge)
	f.err = visualizerpacks.ErrLibraryFull
	requireProblem(t, do(t, h, "POST", admin, body, with(bearer(adminToken), "Content-Type", contentType)), TypeConflict)
	f.err = visualizerpacks.ErrStorageUnavailable
	requireProblem(t, do(t, h, "POST", admin, body, with(bearer(adminToken), "Content-Type", contentType)), TypeCapabilityNotConfigured)
	f.err = nil
	// A form without the file part.
	other, otherType := packUpload(t, "other", []byte("zip bytes"))
	requireProblem(t, do(t, h, "POST", admin, other, with(bearer(adminToken), "Content-Type", otherType)), TypeValidationFailed)
	// A body over the cap never reaches the library.
	f.installed = nil
	big, bigType := packUpload(t, "file", bytes.Repeat([]byte("x"), visualizerpacks.MaxArchiveBytes+musicVisualizerPackFormOverhead))
	requireProblem(t, do(t, h, "POST", admin, big, with(bearer(adminToken), "Content-Type", bigType)), TypePayloadTooLarge)
	if f.installed != nil {
		t.Fatal("an oversize upload reached the library")
	}

	rec = do(t, h, "PATCH", admin+"/rays", `{"enabled":false}`, bearer(adminToken))
	if rec.Code != 200 || f.enabled["rays"] || !strings.Contains(rec.Body.String(), `"enabled":false`) {
		t.Fatal(rec.Code, rec.Body.String())
	}
	requireProblem(t, do(t, h, "PATCH", admin+"/bars", `{"enabled":false}`, bearer(adminToken)), TypeConflict)
	requireProblem(t, do(t, h, "PATCH", admin+"/nobody", `{"enabled":false}`, bearer(adminToken)), TypeNotFound)
	requireProblem(t, do(t, h, "PATCH", admin+"/Not_An_Id", `{"enabled":false}`, bearer(adminToken)), TypeValidationFailed)
	requireProblem(t, do(t, h, "PATCH", admin+"/rays", `{"enabled":false,"more":1}`, bearer(adminToken)), TypeValidationFailed)
	requireProblem(t, do(t, h, "DELETE", admin+"/bars", "", bearer(adminToken)), TypeConflict)
	if rec = do(t, h, "DELETE", admin+"/rays", "", bearer(adminToken)); rec.Code != http.StatusNoContent || len(f.deleted) != 1 {
		t.Fatal(rec.Code, rec.Body.String())
	}
}

func TestMusicVisualizerPackListForTelevisions(t *testing.T) {
	f := &fakeVisualizerPacks{enabled: map[string]bool{"rays": false}}
	deps := pilotDeps(nil, nil)
	deps.MusicVisualizerPacks = f
	h := NewHandler(deps)
	path := Prefix + "/catalog/music-visualizer-packs"
	requireProblem(t, do(t, h, "GET", path, "", nil), TypeAuthenticationRequired)
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	rec := do(t, h, "GET", path, "", viewer)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"bars"`) || strings.Contains(rec.Body.String(), `"id":"rays"`) {
		t.Fatal(rec.Code, rec.Body.String())
	}
	f.enabled["rays"] = true
	rec = do(t, h, "GET", path, "", viewer)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"rays"`) {
		t.Fatal(rec.Code, rec.Body.String())
	}

	without := pilotDeps(nil, nil)
	requireProblem(t, do(t, NewHandler(without), "GET", path, "", viewer), TypeDependencyUnavailable)
}

// A pack's document is answered in one way only: as HTML that a browser will
// not take for a script, under the policy that sandboxes it.
func TestMusicVisualizerPackFrame(t *testing.T) {
	f := &fakeVisualizerPacks{enabled: map[string]bool{"rays": true}}
	deps := pilotDeps(nil, nil)
	deps.MusicVisualizerPacks = f
	h := NewHandler(deps)
	path := Prefix + "/catalog/music-visualizer-packs/rays/frame"

	// No sign-in: a frame's request carries none.
	rec := do(t, h, "GET", path, "", nil)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "var pack = 'rays'") {
		t.Fatal(rec.Code, rec.Body.String())
	}
	header := rec.Header()
	if got := header.Get("Content-Type"); got != "text/html; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := header.Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q", got)
	}
	if got := header.Get("Content-Security-Policy"); got != visualizerpacks.FrameContentSecurityPolicy || !strings.HasPrefix(got, "sandbox allow-scripts;") {
		t.Fatalf("Content-Security-Policy = %q", got)
	}
	if header.Get("Referrer-Policy") != "no-referrer" || header.Get("Cache-Control") != "no-cache" || header.Get("ETag") == "" {
		t.Fatalf("headers = %v", header)
	}

	head := do(t, h, "HEAD", path, "", nil)
	if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Security-Policy") != visualizerpacks.FrameContentSecurityPolicy || head.Header().Get("Content-Length") != header.Get("Content-Length") {
		t.Fatal(head.Code, head.Header())
	}
	same := do(t, h, "GET", path, "", map[string]string{"If-None-Match": header.Get("ETag")})
	if same.Code != http.StatusNotModified || same.Body.Len() != 0 || same.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal(same.Code, same.Header())
	}

	// Every other answer is a problem document that is sandboxed too, and
	// never the pack under another type.
	f.enabled["rays"] = false
	for _, gone := range []string{path, Prefix + "/catalog/music-visualizer-packs/nobody/frame"} {
		rec := do(t, h, "GET", gone, "", nil)
		requireProblem(t, rec, TypeNotFound)
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(rec.Header().Get("Content-Security-Policy"), "sandbox") {
			t.Fatalf("%s: headers = %v", gone, rec.Header())
		}
	}
	for _, other := range []string{"/frame/main.js", "/main.js", "/frame.js", ""} {
		if rec := do(t, h, "GET", Prefix+"/catalog/music-visualizer-packs/bars"+other, "", bearer(adminToken)); rec.Code == 200 {
			t.Fatalf("GET bars%s = 200: a pack is served as its frame and in no other way", other)
		}
	}
	if rec := do(t, h, "POST", Prefix+"/catalog/music-visualizer-packs/bars/frame", "", bearer(adminToken)); rec.Code == 200 {
		t.Fatal("POST frame = 200")
	}
	requireProblem(t, do(t, NewHandler(pilotDeps(nil, nil)), "GET", Prefix+"/catalog/music-visualizer-packs/bars/frame", "", nil), TypeDependencyUnavailable)
}
