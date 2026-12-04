package handlers

import (
	"context"
	"testing"

	"github.com/Silo-Server/silo-server/internal/models"
	"github.com/Silo-Server/silo-server/internal/playback"
)

// A cover video that cannot start (the transcode limit, a failed FFmpeg)
// falls back to the track as audio instead of failing the play.
func TestReplanWithoutMusicCoverVideoV3FallsBackToTheTrack(t *testing.T) {
	handler := NewPlaybackHandler(playback.NewSessionManager(0, 0))
	registry := playback.NewTransformationRegistryV3([]playback.TransformationSpecV3{
		{Name: playback.TransformationAudioToAACV3, RecipeVersion: playback.TransformationAudioToAACRecipeVersionV3, Available: true},
		{Name: playback.TransformationVideoToH264V3, RecipeVersion: playback.TransformationVideoToH264RecipeVersionV3, Available: true},
	})
	presetLocalRegistryV3(handler, registry)
	file := &models.MediaFile{ID: 78, BaseType: "music", FilePath: writePlaybackTestMediaFile(t, "track.m4a"), Container: "mp4", CodecAudio: "aac", Bitrate: 256, AudioChannels: 2, Duration: 240,
		AudioTracks: []models.AudioTrack{{Codec: "aac", Channels: 2, Layout: "stereo", Default: true}}}
	request := v3HandlerStartRequest()
	request.FileID = file.ID
	request.Capabilities.Containers = []string{"mp4"}
	request.ClientPlaybackContext.Deliveries[playback.DeliveryClassHLSV3] = playback.DeliveryCapabilityV3{Enabled: true, SupportedOnDevice: true, VideoCodecs: []string{"h264"}}
	input := playback.PlannerInputV3{Request: request, RequestedFile: file, EffectiveFile: file, Registry: registry,
		Settings: playback.PlannerSettingsV3{TranscodeEnabled: true, MusicCoverVideo: true}}
	result, err := handler.planPlaybackWithCapabilitiesV3(context.Background(), input)
	if err != nil || !playback.IsMusicCoverVideoV3(result.Plan) {
		t.Fatalf("fixture planned %s (err %v), want the cover video", playback.ExplainPlannerResultV3(result), err)
	}
	for _, refusal := range []transportErrorV3{{reason: transcodeLimitReachedReasonV3}, {reason: transcodeStartFailedReasonV3, routePreparation: true}} {
		fallback, ok := handler.replanWithoutSurroundConversionV3(context.Background(), mediaAuthModeV3{}, func() (playback.PlannerInputV3, bool) { return input, true }, result, &refusal)
		if !ok || fallback.Plan == nil || fallback.Plan.Delivery != playback.DeliveryOriginalHTTPV3 || fallback.Plan.EffectiveRecipe.VideoCodec != "" {
			t.Fatalf("%s: fallback = %s (ok %v), want the original file", refusal.reason, playback.ExplainPlannerResultV3(fallback), ok)
		}
	}
}

// Only a native client is offered the cover video: the web client plays
// music in its own player, and a caller that names no client is not one of
// the apps.
func TestMusicCoverVideoV3IsForNativeClients(t *testing.T) {
	handler := NewPlaybackHandler(playback.NewSessionManager(0, 0))
	for name, want := range map[string]bool{"Silo Android TV": true, "Silo iPhone": true, "Silo Web": false, "silo web": false, "": false} {
		ctx := context.WithValue(context.Background(), playbackClientNameContextKey{}, name)
		if got := handler.musicCoverVideoV3(ctx); got != want {
			t.Errorf("client %q: cover video = %v, want %v", name, got, want)
		}
	}
	if handler.musicCoverVideoV3(context.Background()) {
		t.Error("a request without a client name was offered the cover video")
	}
}
