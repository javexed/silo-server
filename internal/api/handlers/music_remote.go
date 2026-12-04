package handlers

import (
	"context"
	"encoding/json"
	"net/http"

	evt "github.com/Silo-Server/silo-server/internal/events"
)

// musicRemoteMessageEvent is the one event of the music_remote channel.
const musicRemoteMessageEvent = "music_remote.message"

// MusicRemoteMessage is what one music client of a profile tells the others:
// who sends it, whom it is for, what kind of message it is and what it says.
// The server relays it as it is.
type MusicRemoteMessage struct {
	From string          `json:"from"`
	To   string          `json:"to,omitempty"`
	Kind string          `json:"kind"`
	Data json.RawMessage `json:"data,omitempty"`
}

// SendMusicRemoteMessage relays a message to the connections of the same
// account and profile that listen on the music_remote channel, on every API
// server. Nothing is stored: a client that is not connected misses it.
func (h *EventsHandler) SendMusicRemoteMessage(ctx context.Context, userID int, profileID string, message MusicRemoteMessage) error {
	if h == nil || h.hub == nil {
		return apiError(http.StatusServiceUnavailable, "events_unavailable", "Realtime events are not available")
	}
	if userID <= 0 || profileID == "" {
		return apiError(http.StatusBadRequest, "bad_request", "A profile is required")
	}
	return h.hub.PublishJSON(ctx, evt.ChannelMusicRemote, musicRemoteMessageEvent, message, evt.PublishOptions{
		UserID:    userID,
		ProfileID: profileID,
		// A plugin has no part in what a profile's own clients tell each other.
		V2Only: true,
	})
}
