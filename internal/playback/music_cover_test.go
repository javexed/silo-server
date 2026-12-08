package playback

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/Silo-Server/silo-server/internal/models"
)

func musicTrackFixtureFileV3(codec, container string) *models.MediaFile {
	return &models.MediaFile{ID: 78, BaseType: "music", FilePath: "/media/track." + container, Container: container, CodecAudio: codec, Bitrate: 320, AudioChannels: 2, Duration: 240,
		AudioTracks: []models.AudioTrack{{Codec: codec, Channels: 2, Layout: "stereo"}}}
}

func musicCoverInputV3(file *models.MediaFile) PlannerInputV3 {
	req := validStartRequestV3()
	req.FileID = file.ID
	req.Capabilities.Containers = []string{"mp4", "mp3", "flac"}
	req.Capabilities.CodecsAudio = append(req.Capabilities.CodecsAudio, "mp3", "flac")
	hls := req.ClientPlaybackContext.Deliveries[DeliveryClassHLSV3]
	hls.VideoCodecs, hls.Subtitles.SidecarText = []string{"h264", "hevc"}, true
	req.ClientPlaybackContext.Deliveries = map[string]DeliveryCapabilityV3{DeliveryClassHLSV3: hls, DeliveryClassOriginalHTTPV3: req.ClientPlaybackContext.Deliveries[DeliveryClassOriginalHTTPV3], DeliveryClassProgressiveV3: req.ClientPlaybackContext.Deliveries[DeliveryClassProgressiveV3]}
	return PlannerInputV3{Request: req, RequestedFile: file, EffectiveFile: file, Settings: PlannerSettingsV3{TranscodeEnabled: true, MusicCoverVideo: true}, Registry: testTransformationRegistryV3()}
}

// A music track plays as its cover video for a client the setting is on for:
// an HLS transcode whose picture is H.264 and whose audio is the track's own
// when MPEG-TS carries it, AAC otherwise.
func TestPlanPlaybackV3MusicCoverVideo(t *testing.T) {
	for codec, wantAudio := range map[string]string{"aac": "copy", "flac": "aac"} {
		input := musicCoverInputV3(musicTrackFixtureFileV3(codec, map[string]string{"aac": "mp4", "flac": "flac"}[codec]))
		result := PlanPlaybackV3(input)
		if result.Plan == nil || result.Plan.Delivery != DeliveryTranscodeHLSV3 || result.PlayMethod != PlayTranscode {
			t.Fatalf("%s: result = %s", codec, ExplainPlannerResultV3(result))
		}
		plan := result.Plan
		if plan.EffectiveRecipe.VideoCodec != "h264" || plan.DecisionReason != "music_cover_video" || plan.Stream.Protocol != StreamHLSV3 {
			t.Fatalf("%s: plan = %#v", codec, plan)
		}
		if result.TargetVideoCodec != "h264" || result.TargetAudioCodec != wantAudio || result.TranscodeAudio != (wantAudio == "aac") {
			t.Fatalf("%s: targets = %q/%q transcode audio %v", codec, result.TargetVideoCodec, result.TargetAudioCodec, result.TranscodeAudio)
		}
		if plan.Subtitle.Mode != SubtitleOffV3 || len(plan.Subtitle.Inventory) != 0 {
			t.Fatalf("%s: subtitle = %#v", codec, plan.Subtitle)
		}
		// A replan after the cover video failed plays the track as audio.
		input.AttemptedKeys = []string{plan.PlanAttemptKey}
		if retry := PlanPlaybackV3(input); retry.Plan == nil || retry.Plan.EffectiveRecipe.VideoCodec != "" {
			t.Fatalf("%s: retry = %s", codec, ExplainPlannerResultV3(retry))
		}
	}
}

// The track's lyrics subtitle, selected by the request, is the plan's
// subtitle, rendered by the client from its sidecar.
func TestPlanPlaybackV3MusicCoverVideoCarriesLyrics(t *testing.T) {
	input := musicCoverInputV3(musicTrackFixtureFileV3("aac", "mp4"))
	input.AdditionalSubtitles = []SubtitleInventoryEntryV3{{CombinedIndex: 0, Codec: "vtt", Source: SubtitleSourceDownloadedV3, Label: "Lyrics", DownloadedSubtitleID: 9}}
	input.Request.SubtitleTrackIndex = new(0)
	result := PlanPlaybackV3(input)
	if result.Plan == nil || result.Plan.Subtitle.Mode != SubtitleRenderV3 || result.SubtitleTrackIndex != 0 || result.DownloadedSubtitleID != 9 {
		t.Fatalf("result = %s", ExplainPlannerResultV3(result))
	}
	if inventory := result.Plan.Subtitle.Inventory; len(inventory) != 1 || inventory[0].Delivery != SubtitleDeliverySidecarV3 || inventory[0].Label != "Lyrics" {
		t.Fatalf("inventory = %#v", inventory)
	}
	if result.Plan.SelectedTracks.Subtitle == nil {
		t.Fatal("the lyrics are not the plan's selected subtitle")
	}
}

// Everything else keeps the audio-only routes: the setting off, another
// audio type, a client whose HLS player takes no picture, no transcoding,
// and a track of unknown length.
func TestPlanPlaybackV3MusicCoverVideoOnlyWhereItShows(t *testing.T) {
	for name, mutate := range map[string]func(*PlannerInputV3){
		"setting off":     func(in *PlannerInputV3) { in.Settings.MusicCoverVideo = false },
		"audiobook":       func(in *PlannerInputV3) { in.EffectiveFile.BaseType = "audiobook" },
		"no transcoding":  func(in *PlannerInputV3) { in.Settings.TranscodeEnabled = false },
		"unknown length":  func(in *PlannerInputV3) { in.EffectiveFile.Duration = 0 },
		"no HLS delivery": func(in *PlannerInputV3) { delete(in.Request.ClientPlaybackContext.Deliveries, DeliveryClassHLSV3) },
		"audio-only HLS player": func(in *PlannerInputV3) {
			hls := in.Request.ClientPlaybackContext.Deliveries[DeliveryClassHLSV3]
			hls.VideoCodecs = nil
			in.Request.ClientPlaybackContext.Deliveries[DeliveryClassHLSV3] = hls
		},
	} {
		input := musicCoverInputV3(musicTrackFixtureFileV3("aac", "mp4"))
		mutate(&input)
		result := PlanPlaybackV3(input)
		if result.Plan == nil || result.Plan.EffectiveRecipe.VideoCodec != "" || result.PlayMethod == PlayTranscode {
			t.Fatalf("%s: result = %s", name, ExplainPlannerResultV3(result))
		}
	}
}

func TestBuildMusicCoverHLSArgs(t *testing.T) {
	dir := t.TempDir()
	cover := filepath.Join(dir, "cover.jpg")
	opts := TranscodeOpts{InputPath: "/media/track.flac", OutputDir: dir, MusicCover: true,
		TargetCodecVideo: "h264", TargetCodecAudio: "aac", TargetAudioBitrateKbps: 256, TargetAudioChannels: 2, SegmentDuration: 2,
		TotalDuration: 240, SeekSeconds: 60, StartSegmentNumber: 30, HWAccel: "nvenc"}

	// An album without a cover gets a plain frame, and a copied track keeps
	// its audio.
	plain := opts
	plain.TargetCodecAudio, plain.SeekSeconds, plain.StartSegmentNumber = "copy", 0, 0
	joined := strings.Join(buildFFmpegArgs(plain), " ")
	if !strings.Contains(joined, "-f lavfi -i color=c=0x181818:s=1280x720:r=1") || !strings.Contains(joined, "-c:a copy") ||
		strings.Contains(joined, "-ss ") || strings.Contains(joined, "-vf ") {
		t.Errorf("plain frame args:\n%s", joined)
	}

	if err := WriteMusicCoverImage(dir, []byte("\xff\xd8\xff\xe0 a JPEG")); err != nil {
		t.Fatal(err)
	}
	args := buildFFmpegArgs(opts)
	joined = strings.Join(args, " ")
	for _, want := range []string{
		"-itsoffset 60.000 -t 180.000 -f image2 -pattern_type none -protocol_whitelist file -loop 1 -framerate 1 -i " + cover,
		"-ss 60.000 -i /media/track.flac",
		"-map 0:v:0 -map 1:a:0",
		"-c:v libx264", "-tune stillimage", "-crf 28", "-bf 0", "-force_key_frames expr:gte(t,n_forced*2)",
		"-c:a aac -b:a 256k -ac 2",
		"-hls_segment_type mpegts", "-start_number 30", filepath.Join(dir, "stream.m3u8"),
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("args lack %q:\n%s", want, joined)
		}
	}
	if slices.Contains(args, "-hwaccel") || strings.Contains(joined, "nvenc") {
		t.Errorf("the cover is encoded on a hardware device:\n%s", joined)
	}

	// The run survives the recipe card a reconstruction rebuilds it from: a
	// transcode of a file without video.
	card := NewRecipeCard(1, "profile", 78, "", opts)
	if card.PlayMethod != PlayTranscode || !card.AudioOnly {
		t.Fatalf("card = %+v", card)
	}
	if rebuilt := card.TranscodeOpts(dir, "", nil); !rebuilt.MusicCover {
		t.Errorf("rebuilt opts lost the cover video: %+v", rebuilt)
	}
}

// The cover is named for its own type, which FFmpeg's image2 reader decodes
// it as, in place of a cover of another type written before; an image of a
// type the picture does not take is not written.
func TestWriteMusicCoverImage(t *testing.T) {
	dir := t.TempDir()
	if err := WriteMusicCoverImage(dir, []byte("\xff\xd8\xff\xe0 a JPEG")); err != nil {
		t.Fatal(err)
	}
	if got := musicCoverImagePath(dir); got != filepath.Join(dir, "cover.jpg") {
		t.Fatalf("cover = %q, want cover.jpg", got)
	}
	if err := WriteMusicCoverImage(dir, []byte("\x89PNG\r\n\x1a\n a PNG")); err != nil {
		t.Fatal(err)
	}
	if got := musicCoverImagePath(dir); got != filepath.Join(dir, "cover.png") {
		t.Fatalf("cover = %q, want cover.png", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "cover.jpg")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the JPEG written before is still there: %v", err)
	}
	if err := WriteMusicCoverImage(dir, []byte("<svg xmlns='http://www.w3.org/2000/svg'/>")); !errors.Is(err, ErrMusicCoverImageType) {
		t.Fatalf("an SVG cover: %v, want ErrMusicCoverImageType", err)
	}
}
