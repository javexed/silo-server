package playback

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
)

// A music track's cover as video. A native client plays a track in its video
// player, which shows nothing for a file without a picture. For such a
// client the planner offers the track as an HLS stream whose video is the
// album's cover, still, with the track's audio beside it; the track's synced
// lyrics, kept as a stored subtitle, are its subtitle track.
// docs/architecture/music-cover-video.md describes it.

const (
	// MusicCoverVideoSettingKey is the server setting that turns the cover
	// video on. It is on while it has no stored value.
	MusicCoverVideoSettingKey = "playback.music_cover_video"
	// MusicLyricsSubtitleProvider is the provider of the stored subtitle that
	// holds a track's synced lyrics.
	MusicLyricsSubtitleProvider = "lyrics"

	decisionReasonMusicCoverVideoV3 = "music_cover_video"

	// The picture: a 16:9 frame with the cover in the upper part, so that
	// lyrics drawn at the foot of the frame stand under it, not on it.
	musicCoverWidth       = 1280
	musicCoverHeight      = 720
	musicCoverImageHeight = 560
	musicCoverImageTop    = 40
	// One frame a second is the slowest a client's stalled-video check
	// leaves alone, and each segment still opens on a keyframe.
	musicCoverFrameRate = 1
	// musicCoverVideoKbps is what the picture adds to the stream, for the
	// plan's bitrate: a keyframe per segment and nothing between.
	musicCoverVideoKbps = 400
	// musicCoverAACKbps is the stereo AAC rate of a track whose own codec
	// MPEG-TS segments cannot carry.
	musicCoverAACKbps = 256
)

// musicCoverImageBase is the name of the cover in a run's output directory,
// before its extension, where restarts and a reconstructed run find it and
// the run's cleanup removes it. It is no segment name, so segment cleanup and
// the segment routes leave it alone.
const musicCoverImageBase = "cover"

// musicCoverImageTypes are the cover types the picture takes, by the type
// http.DetectContentType names, and the extension each is written with:
// FFmpeg's image2 reader picks its decoder by the file's extension, so the
// cover is named for what it is, and the reader is named on the command line
// rather than guessed from the bytes.
var musicCoverImageTypes = []struct{ mediaType, extension string }{
	{"image/jpeg", ".jpg"},
	{"image/png", ".png"},
	{"image/webp", ".webp"},
}

// ErrMusicCoverImageType is a cover of a type the picture does not take.
var ErrMusicCoverImageType = errors.New("the album cover is not a JPEG, PNG or WebP image")

// WriteMusicCoverImage writes a track's cover into a run's output directory,
// named for the image's own type, in place of a cover written there before.
// An image of another type is refused with ErrMusicCoverImageType, and the
// run then has a plain frame.
func WriteMusicCoverImage(dir string, image []byte) error {
	detected := http.DetectContentType(image)
	name := ""
	for _, kind := range musicCoverImageTypes {
		if kind.mediaType == detected {
			name = musicCoverImageBase + kind.extension
		}
	}
	if name == "" {
		return ErrMusicCoverImageType
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	for _, kind := range musicCoverImageTypes {
		if other := musicCoverImageBase + kind.extension; other != name {
			if err := os.Remove(filepath.Join(dir, other)); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
	}
	return os.WriteFile(filepath.Join(dir, name), image, 0o600)
}

// musicCoverImagePath is the cover written into dir, or "" without one.
func musicCoverImagePath(dir string) string {
	for _, kind := range musicCoverImageTypes {
		path := filepath.Join(dir, musicCoverImageBase+kind.extension)
		if _, err := os.Stat(path); err == nil {
			return path
		}
	}
	return ""
}

// musicCoverCopiesAudioV3 reports whether the cover stream carries the
// track's audio as it is: the codecs MPEG-TS segments hold and every HLS
// player decodes.
func musicCoverCopiesAudioV3(codec string) bool {
	switch normalizeCodecV3(codec) {
	case audioCodecAACV3, audioCodecMP3:
		return true
	}
	return false
}

// musicCoverCandidate plans a music track as its cover video, or nil when
// the request does not get one: the setting is off for it, the client's HLS
// player takes no H.264 picture, no encoder can run, or a bitrate cap binds.
// base is the audio-only plan every route of the file starts from.
func (p *candidatePlannerV3) musicCoverCandidate(base PlanV3, audioOK, capExceeded bool) *PlannerResultV3 {
	in, request, source := p.input, p.input.Request, p.source
	hls := request.ClientPlaybackContext.Deliveries[DeliveryClassHLSV3]
	if !in.Settings.MusicCoverVideo || !p.file.IsMusicTrack() || !in.Settings.transcodes() || capExceeded ||
		floatOrZeroV3(source.DurationSeconds) <= 0 || !deliveryAvailableV3(request, DeliveryClassHLSV3) ||
		!containsFoldV3(hls.VideoCodecs, transcodeCodecH264) {
		return nil
	}
	registry := in.hlsVideoRegistry()
	if registry == nil || !registry.Available(TransformationVideoToH264V3) {
		return nil
	}
	subtitle := ResolveSubtitlePolicyV3(p.file, request, false, DeliveryClassHLSV3, in.AdditionalSubtitles, in.AudioTrackIndex, in.SubtitleTrackFacts)
	if subtitle.Terminal != nil {
		// A track that cannot be shown beside the cover is left off.
		subtitle = SubtitlePolicyResultV3{Decision: SubtitleDecisionV3{Mode: SubtitleOffV3}, SelectedIndex: -1, TransportIndex: -1}
	}
	plan := base
	plan.SelectedTracks = selectedTracksForPlanV3(p.file, in.AudioTrackIndex, subtitle)
	plan.Subtitle = subtitle.Decision
	plan.Subtitle.Inventory = BuildSubtitleInventoryV3(p.file, in.AdditionalSubtitles)
	plan.Claims.Subtitles = subtitle.Claims
	plan.Delivery = DeliveryTranscodeHLSV3
	plan.Stream = streamV3(StreamHLSV3, containerHLSV3, mimeHLSV3)
	plan.DecisionReason = decisionReasonMusicCoverVideoV3
	plan.Transformations = append([]TransformationV3{}, videoTransformationForTargetV3(transcodeCodecH264))
	plan.DegradationWarnings = []DegradationWarningV3{}
	plan.EffectiveRecipe.VideoCodec = transcodeCodecH264
	plan.EffectiveRecipe.Width, plan.EffectiveRecipe.Height = intPointerV3(musicCoverWidth), intPointerV3(musicCoverHeight)
	plan.EffectiveRecipe.FrameRate = new(float64(musicCoverFrameRate))
	plan.EffectiveRecipe.DynamicRange = DynamicRangeSDRV3
	result := &PlannerResultV3{PlayMethod: PlayTranscode, TargetVideoCodec: transcodeCodecH264, TargetAudioCodec: codecCopyV3,
		TargetResolution: resolutionLabelV3(musicCoverHeight), SubtitleTrackIndex: subtitle.SelectedIndex, SubtitleTransportTrackIndex: subtitle.TransportIndex,
		SubtitleCodec: subtitle.Codec, DownloadedSubtitleID: subtitle.DownloadedSubtitleID}
	audioKbps := source.BitrateKbps
	if !audioOK || !musicCoverCopiesAudioV3(source.AudioCodec) || !deliverySupportsPlanV3(request, DeliveryClassHLSV3, plan) {
		if !registry.Available(TransformationAudioToAACV3) {
			return nil
		}
		channels := aacOutputChannelsV3(request, DeliveryClassHLSV3, source.AudioChannels, false)
		applyAudioOnlyAACConversionV3(&plan, channels, musicCoverAACKbps, false)
		plan.DecisionReason = decisionReasonMusicCoverVideoV3
		audioKbps = musicCoverAACKbps
		result.TranscodeAudio, result.TargetAudioCodec = true, audioCodecAACV3
		result.SourceAudioChannels = stereoDownmixSourceChannelsV3(source.AudioChannels, channels, true)
		result.TargetAudioChannels, result.TargetAudioBitrateKbps = channels, musicCoverAACKbps
	}
	plan.EffectiveRecipe.BitrateKbps = intPointerV3(audioKbps + musicCoverVideoKbps)
	result.TargetBitrateKbps = musicCoverVideoKbps
	if !deliverySupportsPlanV3(request, DeliveryClassHLSV3, plan) {
		return nil
	}
	p.finalizeV3(&plan)
	if planAttemptedV3(plan, request.ClientPlaybackContext.Output.OutputContextID, in.AttemptedKeys) {
		return nil
	}
	result.Plan = &plan
	return result
}

// IsMusicCoverVideoV3 reports whether plan plays a music track as its cover
// video. Like a surround conversion it only improves on a route the client
// can already play, so a start that cannot run it falls back to that route.
func IsMusicCoverVideoV3(plan *PlanV3) bool {
	return plan != nil && plan.DecisionReason == decisionReasonMusicCoverVideoV3
}

// musicCoverHLS reports whether opts is a music track's cover video run.
func musicCoverHLS(opts TranscodeOpts) bool {
	return opts.MusicCover
}

// buildMusicCoverHLSArgs is buildFFmpegArgs for a music track's cover video:
// the cover image in the output directory, or a plain dark frame without one, held
// still as H.264 at one frame a second, and the track's audio copied or
// encoded to AAC, in MPEG-TS segments with the names, playlist and timestamp
// policy of an encoded transcode, so seeking, segment recovery and pruning
// work unchanged.
//
// The picture is a second input that runs for the rest of the track and is
// shifted to the seek position, so both inputs end together and FFmpeg does
// not wait on -shortest, which never ends a stream it only copies. It is
// encoded on the CPU whatever hardware the server transcodes with: a frame a
// second costs less than opening a hardware encoder does.
func buildMusicCoverHLSArgs(opts TranscodeOpts) []string {
	seek := max(opts.SeekSeconds, 0)
	position := strconv.FormatFloat(seek, 'f', 3, 64)
	args := []string{
		ffmpegHideBannerArg,
		ffmpegLogLevelArg, ffmpegErrorLogLevel,
		"-itsoffset", position,
		"-t", strconv.FormatFloat(max(opts.TotalDuration-seek, 1), 'f', 3, 64),
	}
	frame := fmt.Sprintf("%dx%d", musicCoverWidth, musicCoverHeight)
	image := musicCoverImagePath(opts.OutputDir)
	if image != "" {
		// The image2 reader alone, on a file of the name given (no pattern),
		// through the file protocol alone: whatever the image holds, FFmpeg
		// reads it as the picture its name says and opens nothing else.
		args = append(args, "-f", "image2", "-pattern_type", "none", "-protocol_whitelist", "file",
			"-loop", "1", "-framerate", strconv.Itoa(musicCoverFrameRate), "-i", image)
	} else {
		args = append(args, "-f", "lavfi", "-i", fmt.Sprintf("color=c=0x181818:s=%s:r=%d", frame, musicCoverFrameRate))
	}
	args = append(args, "-fflags", "+genpts+fastseek")
	if seek > 0 {
		args = append(args, "-ss", position)
	}
	args = append(args,
		"-i", opts.InputPath,
		"-map_metadata", "-1",
		"-map_chapters", "-1",
		"-map", "0:v:0",
		"-map", fmt.Sprintf("1:a:%d", max(opts.AudioTrackIndex, 0)),
		"-sn", "-dn",
	)
	args = appendTimestampNormalizationArgs(args, opts)
	if image != "" {
		args = append(args, "-vf", fmt.Sprintf("scale=-2:%d,pad=%d:%d:(ow-iw)/2:%d:color=0x181818,format=yuv420p",
			musicCoverImageHeight, musicCoverWidth, musicCoverHeight, musicCoverImageTop))
	}
	args = append(args,
		"-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-crf", "28", "-pix_fmt", "yuv420p",
		// No B-frames: at a frame a second their reordering would put each
		// picture seconds ahead of its sound in the segments.
		"-bf", "0",
		"-r", strconv.Itoa(musicCoverFrameRate),
		"-threads", "1", "-filter_threads", "1",
		"-sc_threshold", "0",
		"-force_key_frames", fmt.Sprintf("expr:gte(t,n_forced*%d)", opts.SegmentDuration),
	)
	args = appendAudioArgs(args, opts)
	args = append(args,
		"-shortest",
		"-max_muxing_queue_size", "2048",
		"-max_delay", strconv.Itoa(hlsMuxMaxDelayMicros),
		"-f", "hls",
		"-hls_time", strconv.Itoa(opts.SegmentDuration),
		"-hls_list_size", strconv.Itoa(maxSyntheticManifestSegments),
		"-hls_segment_type", OutputContainerMPEGTS,
		"-hls_flags", "independent_segments+temp_file",
		"-hls_segment_filename", filepath.Join(opts.OutputDir, "seg_%05d.ts"),
	)
	if opts.StartSegmentNumber > 0 {
		args = append(args, "-start_number", strconv.Itoa(opts.StartSegmentNumber))
	}
	return append(args, filepath.Join(opts.OutputDir, "stream.m3u8"))
}
