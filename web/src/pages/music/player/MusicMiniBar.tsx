import { Cast, Maximize2, X } from "lucide-react";
import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import { TrackLikeButton } from "@/components/music/TrackActions";
import { useRootHeightProperty } from "@/hooks/useRootHeightProperty";
import { useT } from "@/i18n";
import { trackCoverTitle, type MusicTrack } from "@/lib/music/tracks";
import { SeekBar } from "@/player/components/SeekBar";
import { VolumeControl } from "@/player/components/VolumeControl";
import { formatTime } from "@/player/utils/formatTime";
import { MUSIC_BAR_HEIGHT_PROPERTY } from "./musicPlaybackContext";
import type { MusicQueueControls } from "./musicQueue";
import { MusicTransport } from "./MusicTransport";
import { MUSIC_SEEK_SECONDS } from "./useMusicKeyboardShortcuts";
import type { MusicPlayback } from "./useMusicPlayback";

// The seek bar and volume slider are drawn by the player HUD's styles.
import "@/styles/player-hud.css";

/** Separator between elapsed and total time; not text, so not translated. */
const TIME_SEPARATOR = "/";

interface MusicMiniBarProps {
  track: MusicTrack;
  playback: MusicPlayback;
  queue: MusicQueueControls;
  onClose: () => void;
  onExpand: () => void;
  /** Focus the expand tile on mount (set once the now-playing view has been opened). */
  autoFocusExpand?: boolean;
  /**
   * The screen the bar controls, when the music plays there and not here.
   * Closing the bar then stops controlling it; the screen plays on.
   */
  screenName?: string;
}

/** The bar that stays at the bottom of every page while music is queued. */
export function MusicMiniBar({
  track,
  playback,
  queue,
  onClose,
  onExpand,
  autoFocusExpand,
  screenName,
}: MusicMiniBarProps) {
  const t = useT();
  // The now-playing view unmounts the bar while it covers the page. The height
  // stays published meanwhile, so the padding that clears the bar doesn't drop
  // and pull a page scrolled to its end up under it. MusicPlaybackProvider
  // clears it when the queue is closed.
  const barRef = useRootHeightProperty(MUSIC_BAR_HEIGHT_PROPERTY, {
    includeBottomInset: true,
    keepAfterUnmount: true,
  });

  // Starts where the shell's sidebar ends, as the audiobook bar does, and
  // stands on Silo Music's tabs where they are under it.
  return (
    <div
      ref={barRef}
      role="region"
      aria-label={t("web.music.player.regionLabel")}
      className="bg-background follows-sidebar-collapse fixed end-0 bottom-[var(--music-bar-bottom,0px)] z-40 border-t px-3 pt-2 pb-2 shadow-lg sm:px-6"
      style={{ insetInlineStart: "var(--app-sidebar-offset, 0px)" }}
    >
      <SeekBar
        currentTime={playback.currentTime}
        duration={playback.duration}
        buffered={playback.buffered}
        onSeek={playback.seekTo}
        onSkip={{
          back: () => playback.skip(-MUSIC_SEEK_SECONDS),
          forward: () => playback.skip(MUSIC_SEEK_SECONDS),
        }}
      />

      {/* The title and the tools grow equally around the transport, which
          centres it. On a phone the tools give way and the title takes what
          the transport leaves. */}
      <div className="mt-1 flex items-center gap-x-3 sm:gap-x-5">
        <div className="flex min-w-0 flex-1 basis-0 items-center gap-3">
          <button
            type="button"
            onClick={onExpand}
            autoFocus={autoFocusExpand}
            aria-label={t("web.music.player.openNowPlaying")}
            title={t("web.music.player.openNowPlayingTitle")}
            className="group/tile bg-muted relative h-12 w-12 shrink-0 overflow-hidden rounded-md transition-transform hover:scale-[1.04] focus-visible:scale-[1.04] focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none"
          >
            {track.posterUrl ? (
              <img src={track.posterUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <MusicCoverPlaceholder title={trackCoverTitle(track)} />
            )}
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100">
              <Maximize2 className="h-3.5 w-3.5 text-white" />
            </span>
          </button>
          <div className="flex min-w-0 flex-col gap-0.5">
            <div
              dir="auto"
              className="truncate text-[0.875rem] leading-tight font-semibold tracking-tight sm:text-[0.9375rem]"
              title={track.title}
            >
              {track.title}
            </div>
            {track.artist ? (
              <div
                dir="auto"
                className="text-muted-foreground truncate text-[0.6875rem] leading-tight"
                title={track.artist}
              >
                {track.artist}
              </div>
            ) : null}
            {screenName !== undefined && (
              <div className="text-primary flex min-w-0 items-center gap-1 text-[0.6875rem] leading-tight font-semibold">
                <Cast aria-hidden="true" className="size-3 shrink-0" />
                <span dir="auto" className="truncate">
                  {t("web.music.remote.playingOn", { name: screenName })}
                </span>
              </div>
            )}
            <span
              dir="ltr"
              className="text-muted-foreground font-mono text-[0.6875rem] leading-tight tracking-[0.12em] tabular-nums max-sm:hidden"
            >
              {formatTime(playback.currentTime)}
              <span className="mx-1 opacity-50">{TIME_SEPARATOR}</span>
              {formatTime(playback.duration)}
            </span>
          </div>
        </div>

        <MusicTransport playback={playback} queue={queue} size="bar" compactOnPhone />

        <div className="flex items-center justify-end gap-2 sm:flex-1 sm:basis-0">
          <div className="hidden md:block">
            <VolumeControl
              tone="surface"
              volume={playback.volume}
              muted={playback.muted}
              onVolumeChange={playback.setVolume}
              onMutedChange={playback.setMuted}
            />
          </div>
          <TrackLikeButton track={track} className="max-sm:hidden" />
          <button
            type="button"
            onClick={onClose}
            aria-label={
              screenName === undefined
                ? t("web.music.player.close")
                : t("web.music.remote.release", { name: screenName })
            }
            title={
              screenName === undefined
                ? t("web.music.player.close")
                : t("web.music.remote.release", { name: screenName })
            }
            className="text-muted-foreground hover:text-foreground rounded p-1.5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
