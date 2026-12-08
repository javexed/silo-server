import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AudioLines,
  Cast,
  ChevronDown,
  ChevronsRight,
  Eye,
  EyeOff,
  ListMusic,
  Mic2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useMusicHref } from "@/components/music/musicHref";
import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import PlayingBars from "@/components/music/PlayingBars";
import { TrackLikeButton, TrackMenu } from "@/components/music/TrackActions";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Switch } from "@/components/ui/switch";
import { numberText, useT, type MessageKey } from "@/i18n";
import { buildItemHref } from "@/lib/mediaNavigation";
import { trackCoverTitle, type MusicTrack } from "@/lib/music/tracks";
import { musicTvVisualizerStyleName } from "@/lib/music/tvSettings";
import { musicTintStyle } from "@/lib/music/tint";
import { cn } from "@/lib/utils";
import { SeekBar } from "@/player/components/SeekBar";
import { VolumeControl } from "@/player/components/VolumeControl";
import { formatTime } from "@/player/utils/formatTime";
import { trackAfterFinish, type MusicQueueControls, type MusicQueueSource } from "./musicQueue";
import { MusicTransport } from "./MusicTransport";
import { RemotePackSettings, type RemotePackSettingsProps } from "./RemotePackSettings";
import { MUSIC_SEEK_SECONDS } from "./useMusicKeyboardShortcuts";
import type { MusicPlayback } from "./useMusicPlayback";

import "@/pages/music/music.css";
// The seek bar and volume slider are drawn by the player HUD's styles.
import "@/styles/player-hud.css";

const SOURCE_LABELS: Record<MusicQueueSource["kind"], MessageKey> = {
  album: "web.music.player.fromAlbum",
  playlist: "web.music.player.fromPlaylist",
  artist: "web.music.player.fromArtist",
  // Liked songs is the profile's own playlist of hearts.
  liked: "web.music.player.fromPlaylist",
  radio: "web.music.player.fromRadio",
};

interface NowPlayingProps {
  track: MusicTrack;
  playback: MusicPlayback;
  queue: MusicQueueControls;
  /** Whether similar tracks follow when the queue ends, and the switch that sets it. */
  autoplay: boolean;
  onAutoplayChange: (on: boolean) => void;
  onCollapse: () => void;
  /**
   * The track's lyrics, when there are any to show: the side panel then has
   * two tabs, Up next and Lyrics. Without them it is the queue alone.
   */
  lyrics?: ReactNode;
  /** The screen the view controls, when the music plays there and not here. */
  screenName?: string;
  /**
   * The controlled screen's visualizer, when it has styles to choose from:
   * the style it draws in, whether it draws, and what goes to the next style.
   */
  visualizer?: {
    style: string;
    /** The name a visualizer pack gives itself, from a screen that draws one. */
    name?: string | null;
    on: boolean;
    onNextStyle: () => void;
  };
  /** Whether the controlled screen sets the line being sung over its ambient view, and what changes that. */
  lyricsOverlay?: { on: boolean; onToggle: () => void };
  /**
   * The controlled screen's visualizer pack's scenes: Milkdrop's while it is
   * the style, another pack's while it has some: whether one is on the
   * screen now, whether there is a next one, whether that one can be hidden,
   * and how many are hidden there.
   */
  scenes?: {
    showing: boolean;
    /** True when not said. */
    canNext?: boolean;
    canHide: boolean;
    hidden: number;
    onNext: () => void;
    onHide: () => void;
    onShowHidden: () => void;
  };
  /** The settings of the visualizer pack the controlled screen draws, when it has any to change. */
  packSettings?: RemotePackSettingsProps;
}

/** A button of the view that changes what the controlled screen shows. */
const SCREEN_BUTTON =
  "bg-foreground/10 hover:bg-foreground/15 aria-pressed:text-primary flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors";

/**
 * The full-screen player: the cover on a surface tinted from it, what the
 * queue was started from, the transport, and the queue in play order, where a
 * row jumps to its track.
 */
export function NowPlaying({
  track,
  playback,
  queue,
  autoplay,
  onAutoplayChange,
  onCollapse,
  lyrics,
  screenName,
  visualizer,
  lyricsOverlay,
  scenes,
  packSettings,
}: NowPlayingProps) {
  const t = useT();
  // A pack's style is named by the screen that draws it.
  const styleName = visualizer
    ? musicTvVisualizerStyleName(visualizer.style, t, visualizer.name)
    : null;
  const [panel, setPanel] = useState<"queue" | "lyrics">("queue");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const hasSettings = packSettings !== undefined && packSettings.settings.length > 0;
  const showLyrics = lyrics != null && panel === "lyrics";
  const resolve = useMusicHref();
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

  const upNextRef = useRef<HTMLHeadingElement>(null);
  const next = trackAfterFinish(state);
  const source = state.source;

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label={t("web.music.player.nowPlaying")}
      className="music-now-playing fixed inset-0 z-50 flex flex-col overflow-y-auto"
      style={musicTintStyle(track.posterThumbhash, trackCoverTitle(track))}
    >
      <div className="sticky top-0 z-10 grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-4 py-3 backdrop-blur-md sm:px-6">
        <button
          ref={collapseRef}
          type="button"
          onClick={onCollapse}
          aria-label={t("web.music.player.backToPlayer")}
          title={t("web.music.player.backToPlayer")}
          className="text-foreground/80 hover:text-foreground flex size-11 items-center justify-center rounded-full transition-colors hover:bg-white/[0.06]"
        >
          <ChevronDown aria-hidden="true" className="size-6" />
        </button>
        {source ? (
          <p className="grid min-w-0 justify-items-center gap-0.5 text-center">
            <span className="hero-eyebrow">{t(SOURCE_LABELS[source.kind])}</span>
            <ViewTransitionLink
              to={resolve(source.href)}
              onClick={onCollapse}
              dir="auto"
              className="max-w-full truncate text-sm font-bold hover:underline"
            >
              {source.title}
            </ViewTransitionLink>
          </p>
        ) : (
          <span />
        )}
        <TrackMenu track={track} onNavigate={onCollapse} triggerClassName="size-11 rounded-full" />
      </div>

      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-8 px-6 pt-2 pb-10 sm:gap-10 lg:grid-cols-[minmax(0,32rem)_minmax(0,27rem)] lg:content-center lg:items-stretch lg:justify-center lg:gap-12 lg:px-12">
        <div className="mx-auto flex w-full max-w-[32rem] min-w-0 flex-col gap-5">
          <div className="bg-muted relative mx-auto aspect-square w-full max-w-[min(86vw,22rem)] overflow-hidden rounded-xl shadow-[0_34px_70px_-24px_rgb(0_0_0/0.9)] lg:max-w-[min(100%,52vh)]">
            {track.posterUrl ? (
              <img src={track.posterUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <MusicCoverPlaceholder title={trackCoverTitle(track)} />
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <h1
                dir="auto"
                className="font-display truncate text-2xl leading-tight font-extrabold tracking-[-0.025em] sm:text-3xl"
              >
                {track.title}
              </h1>
              {/* A line with or without an artist: the controls under it do
                  not move from track to track. */}
              <p dir="auto" className="text-foreground/80 min-h-6 truncate text-base">
                {track.artist}
              </p>
              {screenName !== undefined && (
                <p className="text-primary flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                  <Cast aria-hidden="true" className="size-4 shrink-0" />
                  <span dir="auto" className="truncate">
                    {t("web.music.remote.playingOn", { name: screenName })}
                  </span>
                </p>
              )}
              {source?.kind !== "album" && (
                <p className="min-h-5 truncate text-sm">
                  {!track.loose && (
                    <ViewTransitionLink
                      to={resolve(
                        buildItemHref({ contentId: track.albumId, libraryId: track.libraryId }),
                      )}
                      onClick={onCollapse}
                      dir="auto"
                      className="text-foreground/70 hover:text-foreground hover:underline"
                    >
                      {track.albumTitle}
                    </ViewTransitionLink>
                  )}
                </p>
              )}
            </div>
            <TrackLikeButton track={track} className="size-12 [&_svg]:size-6" />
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
              className="text-foreground/70 flex items-center justify-between text-xs tabular-nums"
            >
              <span>{formatTime(playback.currentTime)}</span>
              <span>{formatTime(playback.duration)}</span>
            </div>
          </div>

          <MusicTransport playback={playback} queue={queue} size="full" />

          {(visualizer || lyricsOverlay || scenes || hasSettings) && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {visualizer && (
                <button
                  type="button"
                  aria-pressed={visualizer.on}
                  onClick={visualizer.onNextStyle}
                  className={SCREEN_BUTTON}
                >
                  <AudioLines aria-hidden="true" className="size-5 shrink-0" />
                  {/* A screen with a newer app may draw in a style this one has no name for. */}
                  {styleName
                    ? t("web.music.remote.visualizerStyle", { style: styleName })
                    : t("web.music.tv.visualizer")}
                </button>
              )}
              {/* A screen that shows the lyric video has its words already. */}
              {lyricsOverlay && !(visualizer?.on && visualizer.style === "lyric_video") && (
                <button
                  type="button"
                  aria-pressed={lyricsOverlay.on}
                  onClick={lyricsOverlay.onToggle}
                  className={SCREEN_BUTTON}
                >
                  <Mic2 aria-hidden="true" className="size-5 shrink-0" />
                  {t("web.music.tv.lyricsOverlay")}
                </button>
              )}
              {scenes?.showing && scenes.canNext !== false && (
                <button type="button" onClick={scenes.onNext} className={SCREEN_BUTTON}>
                  <ChevronsRight aria-hidden="true" className="size-5 shrink-0" />
                  {t("web.music.tv.nextScene")}
                </button>
              )}
              {scenes?.showing && scenes.canHide && (
                <button type="button" onClick={scenes.onHide} className={SCREEN_BUTTON}>
                  <EyeOff aria-hidden="true" className="size-5 shrink-0" />
                  {t("web.music.tv.hideScene")}
                </button>
              )}
              {scenes && scenes.hidden > 0 && (
                <button type="button" onClick={scenes.onShowHidden} className={SCREEN_BUTTON}>
                  <Eye aria-hidden="true" className="size-5 shrink-0" />
                  {t("web.music.tv.showHiddenScenes", { count: scenes.hidden })}
                </button>
              )}
              {hasSettings && (
                <button
                  type="button"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen(!settingsOpen)}
                  className={SCREEN_BUTTON}
                >
                  <SlidersHorizontal aria-hidden="true" className="size-5 shrink-0" />
                  {t("web.music.tv.packSettings")}
                </button>
              )}
              {hasSettings && settingsOpen && packSettings && (
                <RemotePackSettings {...packSettings} />
              )}
            </div>
          )}

          <div className="text-foreground/70 flex items-center justify-between gap-3">
            <VolumeControl
              tone="surface"
              volume={playback.volume}
              muted={playback.muted}
              onVolumeChange={playback.setVolume}
              onMutedChange={playback.setMuted}
            />
            {/* What a phone cannot see without scrolling: that music follows the queue. */}
            {autoplay && !state.radio && state.repeat === "off" && (
              <span className="border-primary/60 text-primary shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold lg:hidden">
                {t("web.music.player.autoplayOn")}
              </span>
            )}
            {/* On a phone the queue is below the fold: say what is next and go there. */}
            {next && (
              <button
                type="button"
                onClick={() => upNextRef.current?.scrollIntoView({ block: "start" })}
                className="text-foreground flex min-h-11 min-w-0 items-center gap-2 text-sm font-semibold lg:hidden"
              >
                <span dir="auto" className="truncate">
                  {t("web.music.player.upNextTrack", { title: next.title })}
                </span>
                <ListMusic aria-hidden="true" className="size-5 shrink-0" />
              </button>
            )}
          </div>
        </div>

        <section
          ref={queueRef}
          aria-labelledby="music-queue-heading"
          className="bg-background/55 relative mx-auto w-full max-w-[32rem] min-w-0 scroll-mt-20 rounded-xl p-3 backdrop-blur-md lg:max-h-[min(78vh,48rem)] lg:overflow-y-auto"
        >
          {lyrics != null && (
            <div
              role="tablist"
              aria-label={t("web.music.player.sidePanel")}
              className="flex gap-2 px-2 pt-1 pb-3"
            >
              {(
                [
                  ["queue", "web.music.player.upNext"],
                  ["lyrics", "web.music.player.lyrics"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={panel === id}
                  onClick={() => setPanel(id)}
                  className={cn(
                    "min-h-11 rounded-full px-4 text-sm font-semibold transition-colors",
                    panel === id
                      ? "bg-foreground text-background"
                      : "bg-foreground/10 hover:bg-foreground/15",
                  )}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          )}
          {showLyrics && lyrics}
          <div className={cn("contents", showLyrics && "hidden")}>
            <div className="flex items-baseline justify-between gap-3 px-2 pt-1 pb-2">
              <h2
                ref={upNextRef}
                id="music-queue-heading"
                className="font-display scroll-mt-20 text-lg font-bold"
              >
                {t("web.music.player.upNext")}
              </h2>
              <span className="text-muted-foreground text-xs">
                {t("web.music.player.queuePosition", {
                  position: state.position + 1,
                  count: state.order.length,
                })}
              </span>
            </div>
            {/* A radio always plays on; any other queue does when this is on. */}
            {!state.radio && (
              <label className="hover:bg-foreground/5 mb-1 flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-2">
                <span className="grid">
                  <span className="text-sm font-medium">{t("web.music.player.autoplay")}</span>
                  <span className="text-muted-foreground text-xs">
                    {t("web.music.player.autoplayDescription")}
                  </span>
                </span>
                <Switch checked={autoplay} onCheckedChange={onAutoplayChange} />
              </label>
            )}
            <ol className="grid gap-0.5">
              {state.order.map((trackIndex, position) => {
                const entry = state.tracks[trackIndex];
                if (!entry) return null;
                const isCurrent = position === state.position;
                const previous = state.tracks[state.order[position - 1] ?? -1];
                // The tracks autoplay added are set off from the queue the
                // listener chose, and can be taken off one by one.
                const startsAutoplay =
                  Boolean(entry.autoplay) && !previous?.autoplay && !state.radio;
                const removable = Boolean(entry.autoplay) && position > state.position;
                return (
                  <Fragment key={`${entry.contentId}-${position}`}>
                    {startsAutoplay && (
                      <li className="text-muted-foreground px-2 pt-3 pb-1 text-xs font-semibold tracking-[0.14em] uppercase">
                        {t("web.music.player.autoplaySection")}
                      </li>
                    )}
                    <li ref={isCurrent ? currentRowRef : null} className="flex items-center">
                      <button
                        type="button"
                        onClick={() => queue.jump(position)}
                        aria-current={isCurrent ? "true" : undefined}
                        className={cn(
                          "grid min-h-12 min-w-0 flex-1 grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 text-start text-sm transition-colors",
                          isCurrent ? "bg-primary/15 hover:bg-primary/20" : "hover:bg-white/[0.06]",
                        )}
                      >
                        <span className="text-muted-foreground flex justify-end text-xs tabular-nums">
                          {isCurrent ? (
                            <span className="text-primary">
                              <PlayingBars paused={!playback.playing} />
                            </span>
                          ) : (
                            numberText(position + 1)
                          )}
                        </span>
                        <span className="grid min-w-0">
                          <span
                            dir="auto"
                            className={cn("truncate font-medium", isCurrent && "text-primary")}
                          >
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
                      {removable && (
                        <button
                          type="button"
                          onClick={() => queue.remove(position)}
                          aria-label={t("web.music.player.removeFromQueue", { title: entry.title })}
                          title={t("web.music.player.removeFromQueueTitle")}
                          className="text-muted-foreground hover:text-foreground flex size-11 shrink-0 items-center justify-center rounded-full"
                        >
                          <X aria-hidden="true" className="size-4" />
                        </button>
                      )}
                    </li>
                  </Fragment>
                );
              })}
            </ol>
          </div>
        </section>
      </div>
    </div>
  );
}
