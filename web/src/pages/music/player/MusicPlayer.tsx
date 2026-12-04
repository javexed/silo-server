import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
} from "react";
import { useLocation } from "react-router";
import { useLikedTrackIds, useToggleTrackLike } from "@/hooks/queries/musicTracks";
import MusicLyrics from "@/components/music/MusicLyrics";
import { MusicHrefContext } from "@/components/music/musicHref";
import {
  useMusicTrackLyrics,
  type MusicLyrics as MusicLyricsData,
} from "@/hooks/queries/musicLyrics";
import { isMusicAppPath, isMusicTvPath, toMusicAppHref } from "@/lib/music/app";
import type { MusicTrack } from "@/lib/music/tracks";
import { WatchPlaybackControllerContext } from "@/playback/watchPlaybackContext";
import { MusicMiniBar } from "./MusicMiniBar";
import {
  currentTrack,
  hasNextTrack,
  trackAfterFinish,
  type MusicQueueAction,
  type MusicQueueControls,
  type MusicQueueState,
} from "./musicQueue";
import { EARLY_SKIP_SECONDS, setMusicAutoplay } from "@/lib/music/radio";
import { NowPlaying } from "./NowPlaying";
import { useKeptMusicQueue } from "./useKeptMusicQueue";
import { useMusicKeyboardShortcuts } from "./useMusicKeyboardShortcuts";
import { useMusicMediaSession } from "./useMusicMediaSession";
import { useMusicPlayback, type MusicPlayback } from "./useMusicPlayback";
import { useMusicRadio } from "./useMusicRadio";

/** The player is drawn outside the pages' frame, so it says itself where its links lead. */
const sameHref = (href: string) => href;

/** What the player is doing at one moment. */
export interface MusicPlayerMoment {
  playing: boolean;
  /** Seconds into the track. */
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
}

/**
 * The player's controls for what is outside it: the pages' Play buttons, and
 * a screen carrying out what a remote tells it. The object stays the same
 * while the player is up.
 */
export interface MusicPlayerControls {
  togglePlay: () => void;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  /** Play the track at `position` in the play order. */
  jump: (position: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  remove: (position: number) => void;
  now: () => MusicPlayerMoment;
}

/** What a view of the player is given: the bar, the now-playing view, the television's stage. */
export interface MusicPlayerViewProps {
  track: MusicTrack;
  playback: MusicPlayback;
  queue: MusicQueueControls;
  autoplay: boolean;
  onAutoplayChange: (on: boolean) => void;
  /** The track's lyrics, when it has any. */
  lyrics?: MusicLyricsData;
  /** The element that plays, for a view that draws the sound. */
  audioRef: RefObject<HTMLAudioElement | null>;
  onClose: () => void;
}

const MusicTvStage = lazy(() => import("@/pages/musicApp/tv/MusicTvStage"));

export interface MusicPlayerProps {
  queue: MusicQueueState;
  dispatch: Dispatch<MusicQueueAction>;
  onClose: () => void;
  onPlayingChange: (playing: boolean) => void;
  onControlsChange: (controls: MusicPlayerControls | null) => void;
  /** The profile the queue belongs to; autoplay is its preference. */
  profileId: string | null;
}

export default function MusicPlayer({
  queue,
  dispatch,
  onClose,
  onPlayingChange,
  onControlsChange,
  profileId,
}: MusicPlayerProps) {
  const track = currentTrack(queue);
  const audioRef = useRef<HTMLAudioElement>(null);
  // Tracks skipped in their first half minute, for as long as the player is
  // up: the radio answers fewer tracks like them.
  const skipped = useRef<string[]>([]);
  const { autoplay } = useMusicRadio({ queue, dispatch, profileId, skipped });
  const playback = useMusicPlayback({
    audioRef,
    track,
    startCount: queue.startCount,
    trackAfterFinish: trackAfterFinish(queue),
    onFinished: () => dispatch({ type: "finished" }),
    onNext: () => {
      const audio = audioRef.current;
      if (track && audio && audio.currentTime < EARLY_SKIP_SECONDS && hasNextTrack(queue)) {
        skipped.current = [
          ...skipped.current.filter((id) => id !== track.contentId),
          track.contentId,
        ];
      }
      dispatch({ type: "next" });
    },
    onPrevious: () => dispatch({ type: "previous" }),
    onRestart: () => dispatch({ type: "restart" }),
    onStopRequested: onClose,
    restored: queue.restored,
  });
  useKeptMusicQueue({
    queue,
    profileId,
    playing: playback.playing,
    currentTime: playback.currentTime,
  });
  const [mode, setMode] = useState<"mini" | "now-playing">("mini");
  // The bar unmounts while the now-playing view is open, so once the view has
  // been opened the remounted bar takes focus back on its expand tile.
  const [hasExpanded, setHasExpanded] = useState(false);
  if (mode === "now-playing" && !hasExpanded) setHasExpanded(true);

  // In Silo Music the keys reach further; see useMusicKeyboardShortcuts. Its
  // television frame has its own keys and its own views of the player.
  const { pathname } = useLocation();
  const inTv = isMusicTvPath(pathname);
  const inApp = isMusicAppPath(pathname) && !inTv;
  const liked = useLikedTrackIds();
  const { mutate: toggleLike } = useToggleTrackLike();
  const likeRef = useRef(() => {});
  useEffect(() => {
    likeRef.current = () => {
      if (track) toggleLike({ track, liked: !liked.has(track.contentId) });
    };
  });
  const onToggleLike = useCallback(() => likeRef.current(), []);
  const appKeys = useMemo(() => (inApp ? { onToggleLike } : undefined), [inApp, onToggleLike]);

  // The Lyrics tab is there for a track that has lyrics.
  const lyrics = useMusicTrackLyrics(track?.contentId).data;
  const hasLyrics = (lyrics?.lines.length ?? 0) > 0;

  useMusicMediaSession(track, playback);
  useMusicKeyboardShortcuts({
    playback,
    expanded: mode === "now-playing",
    onToggleExpanded: () => setMode((m) => (m === "mini" ? "now-playing" : "mini")),
    onCollapse: () => setMode("mini"),
    app: appKeys,
    tv: inTv,
  });

  // A video that starts takes the sound.
  const watch = useContext(WatchPlaybackControllerContext);
  const videoSessionActive = watch?.state.request != null;
  const { pause, playing } = playback;
  useEffect(() => {
    if (videoSessionActive) pause();
  }, [pause, videoSessionActive]);

  // One controls object for as long as the player is up; it reads the
  // player as it is when called.
  const latest = useRef({ playback, dispatch });
  useEffect(() => {
    latest.current = { playback, dispatch };
  });
  const controls = useMemo<MusicPlayerControls>(
    () => ({
      togglePlay: () => latest.current.playback.togglePlay(),
      play: () => latest.current.playback.play(),
      pause: () => latest.current.playback.pause(),
      next: () => latest.current.playback.next(),
      previous: () => latest.current.playback.previous(),
      seekTo: (seconds) => latest.current.playback.seekTo(seconds),
      setVolume: (volume) => latest.current.playback.setVolume(volume),
      setMuted: (muted) => latest.current.playback.setMuted(muted),
      jump: (position) => latest.current.dispatch({ type: "jump", position }),
      toggleShuffle: () => latest.current.dispatch({ type: "toggleShuffle" }),
      cycleRepeat: () => latest.current.dispatch({ type: "cycleRepeat" }),
      remove: (position) => latest.current.dispatch({ type: "remove", position }),
      now: () => {
        const { playing, currentTime, duration, volume, muted } = latest.current.playback;
        return { playing, position: currentTime, duration, volume, muted };
      },
    }),
    [],
  );
  useEffect(() => {
    onControlsChange(controls);
    return () => onControlsChange(null);
  }, [controls, onControlsChange]);

  useEffect(() => {
    onPlayingChange(playing);
  }, [onPlayingChange, playing]);

  if (!track) return null;

  const queueControls: MusicQueueControls = {
    state: queue,
    hasNext: hasNextTrack(queue),
    jump: (position) => dispatch({ type: "jump", position }),
    toggleShuffle: () => dispatch({ type: "toggleShuffle" }),
    cycleRepeat: () => dispatch({ type: "cycleRepeat" }),
    remove: (position) => dispatch({ type: "remove", position }),
  };

  return (
    <MusicHrefContext.Provider value={inApp ? toMusicAppHref : sameHref}>
      <audio
        ref={audioRef}
        src={playback.streamUrl || undefined}
        preload="auto"
        style={{ display: "none" }}
      />
      {inTv ? (
        <Suspense fallback={null}>
          <MusicTvStage
            track={track}
            playback={playback}
            queue={queueControls}
            autoplay={autoplay}
            onAutoplayChange={(on) => setMusicAutoplay(profileId, on)}
            lyrics={lyrics && hasLyrics ? lyrics : undefined}
            audioRef={audioRef}
            onClose={onClose}
          />
        </Suspense>
      ) : mode === "mini" ? (
        <MusicMiniBar
          track={track}
          playback={playback}
          queue={queueControls}
          onClose={onClose}
          onExpand={() => setMode("now-playing")}
          autoFocusExpand={hasExpanded}
        />
      ) : (
        <NowPlaying
          track={track}
          playback={playback}
          queue={queueControls}
          autoplay={autoplay}
          onAutoplayChange={(on) => setMusicAutoplay(profileId, on)}
          onCollapse={() => setMode("mini")}
          lyrics={
            lyrics && hasLyrics ? (
              <MusicLyrics
                lyrics={lyrics}
                currentTime={playback.currentTime}
                onSeek={playback.seekTo}
                className="max-h-[60vh] px-1 lg:max-h-[min(62vh,38rem)]"
                lineClassName="text-base sm:text-lg"
              />
            ) : undefined
          }
        />
      )}
    </MusicHrefContext.Provider>
  );
}
