package apiv2

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
)

type fakeMusicRemote struct {
	userID    int
	profileID string
	last      handlers.MusicRemoteMessage
	sent      int
}

func (f *fakeMusicRemote) SendMusicRemoteMessage(_ context.Context, userID int, profileID string, message handlers.MusicRemoteMessage) error {
	f.userID, f.profileID, f.last = userID, profileID, message
	f.sent++
	return nil
}

// musicRemoteFixtureCases pin the music remote relay.
func musicRemoteFixtureCases() []fixtureCase {
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	return []fixtureCase{
		{name: "send_music_remote_message_ok", operationID: opSendMusicRemoteMessage,
			scenario: "A phone tells the profile's screen to play a queue of two tracks from the second.",
			method:   http.MethodPost, path: "/api/v2/catalog/music-remote/messages", headers: viewer,
			body:   `{"from":"phone-Lk31ab","to":"tv-7Qm2x9","kind":"command","data":{"name":"play","track_ids":["episode:kind-of-blue-1-1","episode:kind-of-blue-1-2"],"start_index":1}}`,
			status: http.StatusNoContent},
		{name: "send_music_remote_message_unknown_kind", operationID: opSendMusicRemoteMessage,
			scenario: "A message of a kind the relay does not carry.",
			method:   http.MethodPost, path: "/api/v2/catalog/music-remote/messages", headers: viewer,
			body:   `{"from":"phone-Lk31ab","kind":"shout"}`,
			status: http.StatusUnprocessableEntity, assertHeaders: []string{"Content-Type"}, schema: "#/components/schemas/Problem"},
	}
}

// A message is relayed for the acting account and profile as it was sent, a
// message without a profile or past the size limit is refused, and a server
// without the events hub says the relay is not there.
func TestSendMusicRemoteMessage(t *testing.T) {
	deps, _ := catalogDeps(t)
	remote := &fakeMusicRemote{}
	deps.MusicRemote = remote
	h := NewHandler(deps)
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")
	send := func(body string, headers map[string]string) int {
		t.Helper()
		return do(t, h, "POST", Prefix+"/catalog/music-remote/messages", body, headers).Code
	}

	if code := send(`{"from":"tv-1","kind":"state","data":{"playing":true,"position":12.5,"track":{"title":"So What"}}}`, viewer); code != http.StatusNoContent {
		t.Fatalf("a state message: got %d, want 204", code)
	}
	if remote.sent != 1 || remote.profileID != "p-owner" || remote.userID == 0 || remote.last.From != "tv-1" || remote.last.Kind != "state" ||
		!strings.Contains(string(remote.last.Data), `"position":12.5`) {
		t.Fatalf("relayed: %+v for user %d profile %q", remote.last, remote.userID, remote.profileID)
	}
	if code := send(`{"from":"phone-1","kind":"discover"}`, viewer); code != http.StatusNoContent || remote.last.Data != nil || remote.last.To != "" {
		t.Fatalf("a discover message: got %d, relayed %+v", code, remote.last)
	}
	for name, body := range map[string]string{
		"no sender":           `{"kind":"discover"}`,
		"a sender with a dot": `{"from":"tv.1","kind":"discover"}`,
		"an unknown kind":     `{"from":"tv-1","kind":"shout"}`,
		"data not an object":  `{"from":"tv-1","kind":"state","data":[1,2]}`,
	} {
		if code := send(body, viewer); code != http.StatusUnprocessableEntity {
			t.Fatalf("%s: got %d, want 422", name, code)
		}
	}
	if code := send(`{"from":"tv-1","kind":"discover"}`, bearer(memberToken)); code != http.StatusUnprocessableEntity {
		t.Fatalf("without a profile: got %d, want 422", code)
	}
	big := `{"from":"tv-1","kind":"state","data":{"pad":"` + strings.Repeat("x", musicRemoteMaxBody) + `"}}`
	if code := send(big, viewer); code != http.StatusRequestEntityTooLarge {
		t.Fatalf("a message past the limit: got %d, want 413", code)
	}
	if remote.sent != 2 {
		t.Fatalf("relayed %d messages, want 2", remote.sent)
	}

	deps.MusicRemote = nil
	rec := do(t, NewHandler(deps), "POST", Prefix+"/catalog/music-remote/messages", `{"from":"tv-1","kind":"discover"}`, viewer)
	requireProblem(t, rec, TypeDependencyUnavailable)
}

// Demo visitors share one account and profile: the relay would let one see
// what another plays and play on another's screen, so demo mode refuses it
// to them and the capability says so.
func TestMusicRemoteIsClosedInDemoMode(t *testing.T) {
	deps, _ := catalogDeps(t)
	remote := &fakeMusicRemote{}
	deps.MusicRemote, deps.DemoSettings = remote, fakeSettings{demo: true}
	h := NewHandler(deps)
	viewer := with(bearer(memberToken), "X-Profile-Id", "p-owner")

	rec := do(t, h, "POST", Prefix+"/catalog/music-remote/messages", `{"from":"tv-1","kind":"discover"}`, viewer)
	requireProblem(t, rec, TypePermissionDenied)
	if remote.sent != 0 {
		t.Fatalf("relayed %d messages in demo mode", remote.sent)
	}
	capability := func(deps Dependencies) string {
		t.Helper()
		rec := do(t, NewHandler(deps), "GET", Prefix+"/catalog/search/capabilities", "", viewer)
		if rec.Code != http.StatusOK {
			t.Fatalf("capabilities: %d %s", rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	if body := capability(deps); strings.Contains(body, `"music_remote"`) {
		t.Fatalf("demo mode offers the music remote: %s", body)
	}
	deps.DemoSettings = fakeSettings{}
	if body := capability(deps); !strings.Contains(body, `"music_remote":true`) {
		t.Fatalf("the music remote is not offered outside demo mode: %s", body)
	}
}
