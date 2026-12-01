import { useContext, useEffect, useRef, useState, type Dispatch } from "react";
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
import { NowPlaying } from "./NowPlaying";
import { useMusicKeyboardShortcuts } from "./useMusicKeyboardShortcuts";
import { useMusicMediaSession } from "./useMusicMediaSession";
import { useMusicPlayback } from "./useMusicPlayback";

export interface MusicPlayerControls {
  togglePlay: () => void;
}

export interface MusicPlayerProps {
  queue: MusicQueueState;
  dispatch: Dispatch<MusicQueueAction>;
  onClose: () => void;
  onPlayingChange: (playing: boolean) => void;
  onControlsChange: (controls: MusicPlayerControls | null) => void;
}

export default function MusicPlayer({
  queue,
  dispatch,
  onClose,
  onPlayingChange,
  onControlsChange,
}: MusicPlayerProps) {
  const track = currentTrack(queue);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playback = useMusicPlayback({
    audioRef,
    track,
    startCount: queue.startCount,
    trackAfterFinish: trackAfterFinish(queue),
    onFinished: () => dispatch({ type: "finished" }),
    onNext: () => dispatch({ type: "next" }),
    onPrevious: () => dispatch({ type: "previous" }),
    onRestart: () => dispatch({ type: "restart" }),
    onStopRequested: onClose,
  });
  const [mode, setMode] = useState<"mini" | "now-playing">("mini");
  // The bar unmounts while the now-playing view is open, so once the view has
  // been opened the remounted bar takes focus back on its expand tile.
  const [hasExpanded, setHasExpanded] = useState(false);
  if (mode === "now-playing" && !hasExpanded) setHasExpanded(true);

  useMusicMediaSession(track, playback);
  useMusicKeyboardShortcuts({
    playback,
    expanded: mode === "now-playing",
    onToggleExpanded: () => setMode((m) => (m === "mini" ? "now-playing" : "mini")),
    onCollapse: () => setMode("mini"),
  });

  // A video that starts takes the sound.
  const watch = useContext(WatchPlaybackControllerContext);
  const videoSessionActive = watch?.state.request != null;
  const { pause, togglePlay, playing } = playback;
  useEffect(() => {
    if (videoSessionActive) pause();
  }, [pause, videoSessionActive]);

  useEffect(() => {
    onControlsChange({ togglePlay });
    return () => onControlsChange(null);
  }, [onControlsChange, togglePlay]);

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
  };

  return (
    <>
      <audio
        ref={audioRef}
        src={playback.streamUrl || undefined}
        preload="auto"
        style={{ display: "none" }}
      />
      {mode === "mini" ? (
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
          onCollapse={() => setMode("mini")}
        />
      )}
    </>
  );
}
