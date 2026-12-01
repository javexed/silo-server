import { useEffect, useRef, type CSSProperties } from "react";
import { ChevronDown, Volume2 } from "lucide-react";
import DefaultArtwork from "@/components/DefaultArtwork";
import { TrackLikeButton, TrackMenu } from "@/components/music/TrackActions";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { numberText, useT } from "@/i18n";
import { buildItemHref } from "@/lib/mediaNavigation";
import type { MusicTrack } from "@/lib/music/tracks";
import { getAverageColor } from "@/lib/thumbhash";
import { cn } from "@/lib/utils";
import { SeekBar } from "@/player/components/SeekBar";
import { VolumeControl } from "@/player/components/VolumeControl";
import { formatTime } from "@/player/utils/formatTime";
import type { MusicQueueControls } from "./musicQueue";
import { MusicTransport } from "./MusicTransport";
import { MUSIC_SEEK_SECONDS } from "./useMusicKeyboardShortcuts";
import type { MusicPlayback } from "./useMusicPlayback";

import "@/pages/audiobooks/audiobooks.css";
// The seek bar and volume slider are drawn by the player HUD's styles.
import "@/styles/player-hud.css";

interface NowPlayingProps {
  track: MusicTrack;
  playback: MusicPlayback;
  queue: MusicQueueControls;
  onCollapse: () => void;
}

/** The full-screen player: the track, its transport and the queue in play order. */
export function NowPlaying({ track, playback, queue, onCollapse }: NowPlayingProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  const queueRef = useRef<HTMLElement>(null);
  const currentRowRef = useRef<HTMLLIElement>(null);

  // The view covers the whole app, so take the app out of the tab order and
  // the accessibility tree while it is open, and start keyboard focus here.
  useEffect(() => {
    const root = rootRef.current;
    const covered = Array.from(root?.parentElement?.children ?? []).filter(
      (el): el is HTMLElement => el !== root && el instanceof HTMLElement && !el.inert,
    );
    for (const el of covered) el.inert = true;
    collapseRef.current?.focus();
    return () => {
      for (const el of covered) el.inert = false;
    };
  }, []);

  const { state } = queue;
  // Keep the playing track in view as the queue moves on, where the queue
  // scrolls by itself. On a phone it is part of the page, and following the
  // track there would scroll the cover and transport away.
  useEffect(() => {
    const list = queueRef.current;
    const row = currentRowRef.current;
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    // The list is the rows' offset parent.
    const top = row.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2;
    }
  }, [state.position, state.order]);

  const tint = track.posterThumbhash ? getAverageColor(track.posterThumbhash) : null;
  // The tint the audiobook player's surface reads.
  const tintStyle = tint ? ({ "--book-tint": tint } as CSSProperties) : undefined;

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label={t("web.music.player.nowPlaying")}
      className="audiobook-player bg-background fixed inset-0 z-50 flex flex-col overflow-y-auto"
      style={tintStyle}
    >
      <div className="sticky top-0 z-10 flex items-center px-6 py-4 backdrop-blur-md">
        <button
          ref={collapseRef}
          type="button"
          onClick={onCollapse}
          className="text-foreground/75 hover:text-foreground -ms-2 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium transition-colors hover:bg-white/[0.06]"
        >
          <ChevronDown className="h-5 w-5" />
          <span>{t("web.music.player.backToPlayer")}</span>
        </button>
      </div>

      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-8 px-6 pt-2 pb-10 sm:gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,30rem)] lg:content-center lg:items-center lg:justify-center lg:gap-14 lg:px-12">
        <div className="mx-auto flex w-full max-w-[26rem] min-w-0 flex-col gap-6">
          <div className="bg-muted relative mx-auto aspect-square w-full max-w-[min(70vw,320px)] overflow-hidden rounded-2xl shadow-[0_34px_70px_-24px_rgb(0_0_0/0.9)] lg:max-w-none">
            {track.posterUrl ? (
              <img src={track.posterUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <DefaultArtwork mediaType="music_album" />
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-start gap-1">
              <h1
                dir="auto"
                className="min-w-0 flex-1 text-2xl leading-tight font-extrabold tracking-[-0.025em] text-balance sm:text-[1.75rem]"
              >
                {track.title}
              </h1>
              <TrackLikeButton track={track} />
              <TrackMenu track={track} onNavigate={onCollapse} />
            </div>
            {track.artist && (
              <p dir="auto" className="text-foreground/80 text-base">
                {track.artist}
              </p>
            )}
            <p className="text-sm">
              <ViewTransitionLink
                to={buildItemHref({ contentId: track.albumId, libraryId: track.libraryId })}
                onClick={onCollapse}
                dir="auto"
                className="text-foreground/70 hover:text-foreground hover:underline"
              >
                {track.albumTitle}
              </ViewTransitionLink>
            </p>
          </div>

          <div className="space-y-2">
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
            {/* Time reads left to right in every language, like the timeline. */}
            <div
              dir="ltr"
              className="text-muted-foreground flex items-center justify-between text-xs tabular-nums"
            >
              <span>{formatTime(playback.currentTime)}</span>
              <span>{formatTime(playback.duration)}</span>
            </div>
          </div>

          <MusicTransport playback={playback} queue={queue} size="full" />

          <div className="text-muted-foreground flex items-center justify-center">
            <VolumeControl
              tone="surface"
              volume={playback.volume}
              muted={playback.muted}
              onVolumeChange={playback.setVolume}
              onMutedChange={playback.setMuted}
            />
          </div>
        </div>

        <section
          ref={queueRef}
          aria-labelledby="music-queue-heading"
          className="bg-background/30 relative mx-auto w-full max-w-[30rem] min-w-0 rounded-2xl border border-white/[0.07] p-3 backdrop-blur-md lg:max-h-[min(70vh,44rem)] lg:overflow-y-auto"
        >
          <div className="flex items-baseline justify-between gap-3 px-2 pt-1 pb-2">
            <h2 id="music-queue-heading" className="text-sm font-bold">
              {t("web.music.player.queue")}
            </h2>
            <span className="text-muted-foreground text-xs">
              {t("web.music.player.queuePosition", {
                position: state.position + 1,
                count: state.order.length,
              })}
            </span>
          </div>
          <ol className="grid gap-0.5">
            {state.order.map((trackIndex, position) => {
              const entry = state.tracks[trackIndex];
              if (!entry) return null;
              const isCurrent = position === state.position;
              return (
                <li key={`${entry.contentId}-${position}`} ref={isCurrent ? currentRowRef : null}>
                  <button
                    type="button"
                    onClick={() => queue.jump(position)}
                    aria-current={isCurrent ? "true" : undefined}
                    className={cn(
                      "grid w-full grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-2 py-2 text-start text-sm transition-colors",
                      isCurrent ? "bg-primary/15 hover:bg-primary/20" : "hover:bg-white/[0.06]",
                    )}
                  >
                    <span className="text-muted-foreground flex justify-center text-xs tabular-nums">
                      {isCurrent ? (
                        <Volume2 className="text-primary h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        numberText(position + 1)
                      )}
                    </span>
                    <span className="grid min-w-0">
                      <span dir="auto" className="truncate font-medium">
                        {entry.title}
                      </span>
                      {entry.artist && (
                        <span dir="auto" className="text-muted-foreground truncate text-xs">
                          {entry.artist}
                        </span>
                      )}
                    </span>
                    {entry.durationSeconds > 0 && (
                      <span dir="ltr" className="text-muted-foreground text-xs tabular-nums">
                        {formatTime(entry.durationSeconds)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </div>
  );
}
