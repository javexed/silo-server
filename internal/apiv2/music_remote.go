package apiv2

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/Silo-Server/silo-server/internal/api/handlers"
	"github.com/Silo-Server/silo-server/internal/ratelimit"
)

// The music remote: a profile's music clients telling each other what plays.
// A client that plays for a room (a television) announces itself and reports
// its state; another client of the same profile (a phone) finds it and tells
// it what to play. The server relays each message on the music_remote events
// channel to that account's connections bound to the same profile, and keeps
// nothing: there is no list of screens and no queue on the server.

// MusicRemoteService relays music remote messages.
type MusicRemoteService interface {
	SendMusicRemoteMessage(ctx context.Context, userID int, profileID string, message handlers.MusicRemoteMessage) error
}

// musicRemoteMaxBody bounds one message: a command that names a queue of a
// few hundred tracks by id fits several times.
const musicRemoteMaxBody = 64 << 10

// MusicRemoteMessage is the sendMusicRemoteMessage body.
type MusicRemoteMessage struct {
	From string         `json:"from" minLength:"1" maxLength:"64" pattern:"^[A-Za-z0-9_-]+$" doc:"The sending client: an id it made up for itself and keeps while it runs" example:"tv-7Qm2x9"`
	To   string         `json:"to,omitempty" maxLength:"64" pattern:"^[A-Za-z0-9_-]*$" doc:"The client the message is for; absent for every client of the profile" example:"phone-Lk31ab"`
	Kind string         `json:"kind" enum:"discover,hello,state,command,bye" doc:"discover asks which screens are there; hello is a screen's answer and its announcement when it opens; state is a screen reporting what it plays; command tells a screen what to do; bye is a screen closing" example:"command"`
	Data map[string]any `json:"data,omitempty" doc:"What the message says, as the clients agree it; the server relays it unread. See the music remote document"`
}

// MusicRemoteMessageInput is the sendMusicRemoteMessage request.
type MusicRemoteMessageInput struct {
	Body MusicRemoteMessage
}

const opSendMusicRemoteMessage = "sendMusicRemoteMessage"

func registerMusicRemote(reg *Registry) {
	send := humaOp(http.MethodPost, Prefix+"/catalog/music-remote/messages", opSendMusicRemoteMessage, "catalog",
		"Relay a message to the acting profile's other music clients on the music_remote events channel. Nothing is stored; a client that is not connected misses it. In demo mode a caller that is not an administrator is refused: demo visitors share one account and profile, so they would see and control each other's screens.")
	send.DefaultStatus = http.StatusNoContent
	Register(reg, Operation{Operation: send, Class: ClassProfileScoped, ServiceBacked: true, RetrySafety: RetrySafetyNonRetryable, MaxBodyBytes: musicRemoteMaxBody,
		// Demo visitors share one account: a relay between them would let one
		// see what another plays and play on another's screen.
		DemoRestricted: true,
		// Each message is fanned out to every client of the profile.
		RateLimitBucket: ratelimit.MusicRemoteBucket},
		reg.sendMusicRemoteMessage)
}

func (reg *Registry) sendMusicRemoteMessage(ctx context.Context, in *MusicRemoteMessageInput) (*struct{}, error) {
	if reg.deps.MusicRemote == nil {
		return nil, unavailable("music remote")
	}
	message := handlers.MusicRemoteMessage{From: in.Body.From, To: in.Body.To, Kind: in.Body.Kind}
	if in.Body.Data != nil {
		data, err := json.Marshal(in.Body.Data)
		if err != nil {
			return nil, NewProblem(TypeValidationFailed, "The request did not pass validation; see errors.").
				WithErrors(ProblemError{Location: "body.data", Code: codeInvalid, Detail: "data is not an object that can be relayed"})
		}
		message.Data = data
	}
	if err := reg.deps.MusicRemote.SendMusicRemoteMessage(ctx, claimsFrom(ctx).UserID, profileFrom(ctx), message); err != nil {
		return nil, serviceProblem(err)
	}
	return nil, nil
}
