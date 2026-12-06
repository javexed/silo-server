import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AudioLines,
  ChevronsRight,
  Eye,
  EyeOff,
  Heart,
  LayoutGrid,
  Mic2,
  MonitorCog,
  Palette,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router";

import MusicLyrics from "@/components/music/MusicLyrics";
import { useMusicAlbumShelf } from "@/hooks/queries/musicAlbums";
import { useLikedTrackIds, useToggleTrackLike } from "@/hooks/queries/musicTracks";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useT, type MessageKey } from "@/i18n";
import { MUSIC_TV_PATH, musicTvHref } from "@/lib/music/app";
import { musicTintStyle } from "@/lib/music/tint";
import { trackAlbumTitle, trackCoverTitle } from "@/lib/music/tracks";
import {
  MUSIC_TV_GRAPHICS,
  MUSIC_TV_GRAPHICS_LABELS,
  musicTvVisualizerStyleName,
  nextMusicTvVisualizerStyle,
  setMusicTvSettings,
  useMusicTvSettings,
} from "@/lib/music/tvSettings";
import { useListedVisualizerPacks } from "@/lib/music/visualizerPacks";
import type { MusicPlayerViewProps } from "@/pages/music/player/MusicPlayer";
import type { MusicQueueSource } from "@/pages/music/player/musicQueue";
import { MUSIC_SEEK_SECONDS } from "@/pages/music/player/useMusicKeyboardShortcuts";
import { formatTime } from "@/player/utils/formatTime";
import { canChooseGraphics, forgetGraphicsRecord, measureGraphicsTier } from "./graphicsTier";
import { milkdropSceneCommand, useMilkdropScene } from "./milkdropScenes";
import TvLyricLines from "./TvLyricLines";
import { TvPackSceneButton, TvPackSceneName } from "./TvPackScenes";
import { TvArt, TvTrackRow } from "./TvParts";
import { useTvSlot } from "./tvSlots";
import TvVisualizer from "./TvVisualizer";
import {
  awaitsPackList,
  canVisualizeAudio,
  coversTheView,
  drawnVisualizerStyle,
  isMilkdropStyle,
  useVisualizerStyles,
} from "./visualizerSupport";

import "@/pages/music/music.css";

/** Without a key for this long, now playing gives way to the ambient view. */
const AMBIENT_AFTER_MS = 120_000;
/**
 * How many of the tracks that follow now playing lists. Their room is kept
 * whatever the track (musicTv.css), under a title's two lines: three rows is
 * what a 16:9 screen has left.
 */
const NEXT_TRACKS = 3;
/** The ambient view's collage: its tiles, and how often one changes. */
const COLLAGE_TILES = 15;
const COLLAGE_SWAP_MS = 9000;
/** A scene that was asked for has its name on the screen for this long. */
const SCENE_NAME_MS = 4000;

const SOURCE_LABELS: Record<MusicQueueSource["kind"], MessageKey> = {
  album: "web.music.player.fromAlbum",
  playlist: "web.music.player.fromPlaylist",
  artist: "web.music.player.fromArtist",
  liked: "web.music.player.fromPlaylist",
  radio: "web.music.player.fromRadio",
};

/** Where the player is in its track, as a slider a remote moves with Left and Right. */
function TvSeekBar({ playback }: Pick<MusicPlayerViewProps, "playback">) {
  const t = useT();
  const { currentTime, duration } = playback;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") playback.skip(-MUSIC_SEEK_SECONDS);
    else if (event.key === "ArrowRight") playback.skip(MUSIC_SEEK_SECONDS);
    else return;
    event.preventDefault();
  };
  // A pointer, as of a laptop that feeds the television, seeks where it presses.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (duration <= 0 || box.width <= 0) return;
    const along = (event.clientX - box.left) / box.width;
    const share = getComputedStyle(event.currentTarget).direction === "rtl" ? 1 - along : along;
    playback.seekTo(Math.min(1, Math.max(0, share)) * duration);
  };
  return (
    <div className="tv-seek">
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("web.music.tv.seek")}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
        aria-valuetext={formatTime(currentTime)}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        className="tv-seek-track"
      >
        <div className="tv-seek-rail">
          <div
            className="tv-seek-fill"
            style={{
              width: `${duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0}%`,
            }}
          />
        </div>
      </div>
      <div dir="ltr" className="tv-seek-times tv-muted">
        <span>{formatTime(currentTime)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}

/** The big now playing: the cover, what plays, the transport, and what follows. */
function TvNowPlaying({ track, playback, queue, lyrics }: MusicPlayerViewProps) {
  const t = useT();
  const navigate = useNavigate();
  const settings = useMusicTvSettings();
  const liked = useLikedTrackIds().has(track.contentId);
  const { mutate: toggleLike } = useToggleTrackLike();
  const { state } = queue;
  const source = state.source;
  const upcoming = state.order
    .slice(state.position + 1, state.position + 1 + NEXT_TRACKS)
    .map((index, offset) => ({
      entry: state.tracks[index]!,
      position: state.position + 1 + offset,
    }));
  const repeatLabel =
    state.repeat === "one"
      ? t("web.music.player.repeatOne")
      : state.repeat === "all"
        ? t("web.music.player.repeatAll")
        : t("web.music.player.repeatOff");

  // Left alone while it plays, the screen goes to the ambient view.
  const playing = playback.playing;
  useEffect(() => {
    if (!playing || !settings.ambientWhenIdle) return;
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void navigate(musicTvHref("ambient")), AMBIENT_AFTER_MS);
    };
    arm();
    window.addEventListener("keydown", arm);
    window.addEventListener("pointerdown", arm);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", arm);
      window.removeEventListener("pointerdown", arm);
    };
  }, [navigate, playing, settings.ambientWhenIdle]);

  return (
    <div
      role="region"
      aria-label={t("web.music.player.nowPlaying")}
      className="tv-now music-now-playing"
      style={musicTintStyle(track.posterThumbhash, trackCoverTitle(track))}
    >
      <div className="tv-cover">
        <TvArt url={track.posterUrl} title={trackCoverTitle(track)} />
      </div>
      <div className="tv-now-side">
        {/* Every line keeps its room, with or without words in it: the
            controls under them stand where they stood for the last track. */}
        <div className="tv-now-head">
          <p className="tv-eyebrow tv-truncate" aria-hidden={source ? undefined : true}>
            {source && [t(SOURCE_LABELS[source.kind]), source.title].join(" · ")}
          </p>
          <h1 dir="auto" className="tv-title">
            {track.title}
          </h1>
          <p dir="auto" className="tv-artist tv-truncate">
            {[track.artist, trackAlbumTitle(track)].filter(Boolean).join(" · ")}
          </p>
        </div>

        <TvSeekBar playback={playback} />

        <div dir="ltr" className="tv-row">
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-pressed={state.shuffle}
            aria-label={t("web.music.player.shuffle")}
            onClick={queue.toggleShuffle}
          >
            <Shuffle aria-hidden="true" />
          </button>
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-label={t("web.music.player.previous")}
            onClick={playback.previous}
          >
            <SkipBack aria-hidden="true" fill="currentColor" />
          </button>
          <button
            type="button"
            className="tv-button tv-button-play"
            aria-label={playing ? t("web.music.player.pause") : t("web.music.player.play")}
            onClick={playback.togglePlay}
            data-tv-default=""
          >
            {playing ? (
              <Pause aria-hidden="true" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play aria-hidden="true" fill="currentColor" strokeWidth={0} />
            )}
          </button>
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-label={t("web.music.player.next")}
            onClick={playback.next}
            disabled={!queue.hasNext}
          >
            <SkipForward aria-hidden="true" fill="currentColor" />
          </button>
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-pressed={state.repeat !== "off"}
            aria-label={repeatLabel}
            onClick={queue.cycleRepeat}
          >
            {state.repeat === "one" ? (
              <Repeat1 aria-hidden="true" />
            ) : (
              <Repeat aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-pressed={liked}
            aria-label={t("web.music.track.like", { title: track.title })}
            onClick={() => toggleLike({ track, liked: !liked })}
          >
            <Heart aria-hidden="true" fill={liked ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="tv-row">
          {/* Without lyrics the button keeps its place, unseen and out of the focus's way. */}
          <button
            type="button"
            className="tv-button"
            disabled={!lyrics}
            aria-hidden={lyrics ? undefined : true}
            data-absent={lyrics ? undefined : ""}
            onClick={() => void navigate(musicTvHref("lyrics"))}
          >
            <Mic2 aria-hidden="true" />
            {t("web.music.player.lyrics")}
          </button>
          <button
            type="button"
            className="tv-button"
            onClick={() => void navigate(musicTvHref("ambient"))}
          >
            <Sparkles aria-hidden="true" />
            {t("web.music.tv.ambient")}
          </button>
          <button
            type="button"
            className="tv-button"
            onClick={() => void navigate(musicTvHref("browse"))}
          >
            <LayoutGrid aria-hidden="true" />
            {t("web.music.tv.browse")}
          </button>
        </div>

        {/* As tall with one track to come, or none, as with all its rows. */}
        {upcoming.length > 0 ? (
          <section aria-labelledby="tv-up-next" className="tv-next">
            <h2 id="tv-up-next" className="tv-eyebrow">
              {t("web.music.player.upNext")}
            </h2>
            {upcoming.map(({ entry, position }) => (
              <TvTrackRow
                key={`${entry.contentId}-${position}`}
                track={entry}
                onSelect={() => queue.jump(position)}
              />
            ))}
          </section>
        ) : (
          <div aria-hidden="true" className="tv-next" />
        )}
      </div>
    </div>
  );
}

/** The lyrics, large: the line being sung in the middle of the screen. */
function TvLyrics({ track, playback, lyrics }: MusicPlayerViewProps) {
  const t = useT();
  const navigate = useNavigate();
  const playing = playback.playing;
  if (!lyrics) return null;
  return (
    <div
      role="region"
      aria-label={t("web.music.player.lyrics")}
      className="tv-lyrics music-now-playing"
      style={musicTintStyle(track.posterThumbhash, trackCoverTitle(track))}
    >
      <div className="tv-lyrics-side">
        <div className="tv-cover">
          <TvArt url={track.posterUrl} title={trackCoverTitle(track)} />
        </div>
        <div style={{ display: "grid", gap: "0.2em" }}>
          <p dir="auto" className="tv-subheading tv-truncate">
            {track.title}
          </p>
          {track.artist && (
            <p dir="auto" className="tv-muted tv-truncate">
              {track.artist}
            </p>
          )}
        </div>
        <div className="tv-row">
          <button
            type="button"
            className="tv-button tv-button-round"
            aria-label={playing ? t("web.music.player.pause") : t("web.music.player.play")}
            onClick={playback.togglePlay}
            data-tv-default=""
          >
            {playing ? (
              <Pause aria-hidden="true" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play aria-hidden="true" fill="currentColor" strokeWidth={0} />
            )}
          </button>
          <button type="button" className="tv-button" onClick={() => void navigate(MUSIC_TV_PATH)}>
            {t("web.music.player.nowPlaying")}
          </button>
        </div>
      </div>
      <MusicLyrics
        lyrics={lyrics}
        currentTime={playback.currentTime}
        className="tv-lyrics-box"
        lineClassName="tv-lyrics-line"
      />
    </div>
  );
}

/** A cover of the collage: a picture, or the placeholder drawn from a title. */
interface CollageCover {
  url?: string;
  title: string;
}

/** Covers for the collage: the queue's, then albums of the library, each once. */
function useCollageCovers({ track, queue }: Pick<MusicPlayerViewProps, "track" | "queue">) {
  const shelf = useMusicAlbumShelf("added", track.libraryId ?? 0);
  return useMemo(() => {
    const covers = new Map<string, CollageCover>();
    for (const index of queue.state.order) {
      const entry = queue.state.tracks[index];
      if (!entry) continue;
      const title = trackCoverTitle(entry);
      covers.set(entry.posterUrl ?? title, { url: entry.posterUrl, title });
    }
    for (const album of shelf.data ?? []) {
      covers.set(album.poster_url ?? album.title, { url: album.poster_url, title: album.title });
    }
    return Array.from(covers.values());
  }, [queue.state.order, queue.state.tracks, shelf.data]);
}

/** The name of a Milkdrop scene that was asked for, for a few seconds; nothing for one that came by itself. */
function TvSceneName() {
  const scene = useMilkdropScene();
  const asked = scene?.asked ?? 0;
  // The asking whose name has had its time.
  const [over, setOver] = useState(asked);
  useEffect(() => {
    if (asked === over) return;
    const timer = window.setTimeout(() => setOver(asked), SCENE_NAME_MS);
    return () => window.clearTimeout(timer);
  }, [asked, over]);
  if (!scene || asked === 0 || asked === over) return null;
  return (
    <p key={asked} role="status" className="tv-scene-name">
      {scene.title}
    </p>
  );
}

/**
 * Milkdrop's own buttons, in a row above the view's: the hidden scenes back,
 * this scene hidden, the next scene. The row is held at its end, where Next
 * scene is; Hide scene keeps its place while hiding is not offered.
 */
function TvSceneButtons() {
  const t = useT();
  const scene = useMilkdropScene();
  const hidden = useMusicTvSettings().hiddenScenes.length;
  const canHide = scene?.canHide ?? false;
  const hideRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  // A button that goes away under the focus hands it to Next scene.
  useLayoutEffect(() => {
    if (!canHide && document.activeElement === hideRef.current) nextRef.current?.focus();
  }, [canHide]);
  return (
    <div className="tv-ambient-scenes">
      {hidden > 0 && (
        <button
          type="button"
          className="tv-button"
          onClick={() => {
            nextRef.current?.focus();
            setMusicTvSettings({ hiddenScenes: [] });
          }}
        >
          <Eye aria-hidden="true" />
          {t("web.music.tv.showHiddenScenes", { count: hidden })}
        </button>
      )}
      <button
        ref={hideRef}
        type="button"
        className="tv-button"
        disabled={!canHide}
        aria-hidden={canHide ? undefined : true}
        data-absent={canHide ? undefined : ""}
        onClick={() => milkdropSceneCommand("hide")}
      >
        <EyeOff aria-hidden="true" />
        {t("web.music.tv.hideScene")}
      </button>
      <button
        ref={nextRef}
        type="button"
        className="tv-button"
        onClick={() => milkdropSceneCommand("next")}
      >
        <ChevronsRight aria-hidden="true" />
        {t("web.music.tv.nextScene")}
      </button>
    </div>
  );
}

/**
 * How much the graphics card is asked for, in the corner over the view's
 * rows: a button, and beside it while it is open the three choices, of which
 * Auto is what the card was measured to manage. They close when the focus
 * leaves them. Choosing Auto by hand measures the card again.
 */
function TvGraphicsChoice() {
  const t = useT();
  const { graphics } = useMusicTvSettings();
  const [open, setOpen] = useState(false);
  return (
    <div
      className="tv-ambient-graphics"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {open &&
        MUSIC_TV_GRAPHICS.map((choice) => (
          <button
            key={choice}
            type="button"
            className="tv-button"
            aria-pressed={graphics === choice}
            onClick={() => {
              if (choice === "auto") forgetGraphicsRecord();
              setMusicTvSettings({ graphics: choice });
              if (choice === "auto") measureGraphicsTier();
            }}
          >
            {t(MUSIC_TV_GRAPHICS_LABELS[choice])}
          </button>
        ))}
      <button
        type="button"
        className="tv-button tv-button-round"
        aria-label={t("web.music.tv.graphics")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MonitorCog aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * The ambient view, for a screen nobody is looking at closely: a slow collage
 * of covers, the sound drawn in the chosen style where the browser can draw
 * it, and what plays small in a corner.
 */
function TvAmbient({ track, playback, queue, lyrics, audioRef }: MusicPlayerViewProps) {
  const t = useT();
  const navigate = useNavigate();
  const settings = useMusicTvSettings();
  const covers = useCollageCovers({ track, queue });
  const canDraw = canVisualizeAudio();
  const reducedMotion = usePrefersReducedMotion();
  const styles = useVisualizerStyles();
  // What is drawn: nothing, or the chosen style, or the first one when the
  // chosen one cannot be drawn here. Under reduced motion it is the cover
  // with its glow, whatever was chosen. A pack's style waits for the server
  // to say which packs there are: nothing is drawn for that moment.
  const style = drawnVisualizerStyle(settings.visualizerStyle, styles);
  useListedVisualizerPacks();
  const waiting = !reducedMotion && awaitsPackList(settings.visualizerStyle);
  const drawn =
    !canDraw || !settings.visualizer || waiting ? null : reducedMotion ? "pulse" : style;
  // These cover the screen: the collage under them would be drawn for nobody.
  const collage = !coversTheView(drawn);
  // A graphics card that was not measured yet is, the first time a picture
  // is drawn here: which styles there are comes of it.
  const measured = drawn !== null && !reducedMotion;
  useEffect(() => {
    if (measured) measureGraphicsTier();
  }, [measured, settings.graphics]);
  // The words: the lyric video's, which are that style, or the line set over
  // any other picture when that is asked for and the track's lyrics have
  // times. Motion spared, the video's words are set over the still cover.
  const video = canDraw && settings.visualizer && style === "lyric_video";
  const words = video
    ? reducedMotion
      ? "overlay"
      : "video"
    : settings.lyricsOverlay && lyrics?.synced
      ? "overlay"
      : null;

  // Each tile shows a cover; every few seconds one tile takes another.
  const [tiles, setTiles] = useState<number[]>(() =>
    Array.from({ length: COLLAGE_TILES }, (_, index) => index),
  );
  const count = covers.length;
  useEffect(() => {
    if (count <= 1 || !collage) return;
    const id = window.setInterval(() => {
      setTiles((shown) => {
        const next = [...shown];
        const tile = Math.floor(Math.random() * next.length);
        next[tile] = (Math.max(...next) + 1) % Math.max(count, next.length + 1);
        return next;
      });
    }, COLLAGE_SWAP_MS);
    return () => window.clearInterval(id);
  }, [collage, count]);

  const { currentTime, duration } = playback;
  return (
    <div
      role="region"
      aria-label={t("web.music.tv.ambient")}
      className="tv-ambient"
      data-visualizer={drawn ?? undefined}
      data-lyrics={words ?? undefined}
    >
      {collage && (
        <div aria-hidden="true" className="tv-collage">
          {tiles.map((cover, tile) => {
            const shown = count > 0 ? covers[cover % count] : undefined;
            return (
              <div key={tile} className="tv-collage-tile">
                {shown && (
                  <div key={shown.url ?? shown.title} className="tv-collage-cover">
                    <TvArt url={shown.url} title={shown.title} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div aria-hidden="true" className="tv-ambient-shade" />
      {drawn && (
        <TvVisualizer
          audioRef={audioRef}
          style={style}
          cover={{
            url: track.posterUrl,
            title: trackCoverTitle(track),
            thumbhash: track.posterThumbhash,
            trackKey: track.contentId,
            track: {
              title: track.title,
              artist: track.artist,
              album: trackAlbumTitle(track),
              duration: playback.duration,
            },
          }}
          lyrics={lyrics}
          reducedMotion={reducedMotion}
        />
      )}
      {words && (
        <TvLyricLines
          // A track's lines are not the last one's.
          key={track.contentId}
          audioRef={audioRef}
          lyrics={lyrics}
          currentTime={playback.currentTime}
          variant={words}
          still={reducedMotion}
          title={track.title}
          artist={track.artist}
        />
      )}
      <div className="tv-ambient-info">
        <span className="tv-track-cover">
          <TvArt url={track.posterUrl} title={trackCoverTitle(track)} />
        </span>
        <span style={{ display: "grid", minWidth: 0, gap: "0.15em" }}>
          <span dir="auto" className="tv-subheading tv-truncate">
            {track.title}
          </span>
          {track.artist && (
            <span dir="auto" className="tv-truncate">
              {track.artist}
            </span>
          )}
        </span>
      </div>
      {isMilkdropStyle(drawn) && <TvSceneName />}
      {drawn && <TvPackSceneName />}
      {measured && canChooseGraphics() && <TvGraphicsChoice />}
      <div className="tv-ambient-controls">
        {isMilkdropStyle(drawn) && <TvSceneButtons />}
        {drawn && <TvPackSceneButton />}
        {/* First of the row, which is held at its end: a longer or shorter
            style name moves no other button. */}
        {drawn && !reducedMotion && styles.length > 1 && (
          <button
            type="button"
            className="tv-button"
            onClick={() =>
              setMusicTvSettings({ visualizerStyle: nextMusicTvVisualizerStyle(style, styles) })
            }
          >
            <Palette aria-hidden="true" />
            {t("web.music.tv.visualizerStyleButton", {
              style: musicTvVisualizerStyleName(style, t) ?? "",
            })}
          </button>
        )}
        {/* The lyric video has its words already. */}
        {!video && (
          <button
            type="button"
            className="tv-button"
            aria-pressed={settings.lyricsOverlay}
            onClick={() => setMusicTvSettings({ lyricsOverlay: !settings.lyricsOverlay })}
          >
            <Mic2 aria-hidden="true" />
            {t("web.music.tv.lyricsOverlay")}
          </button>
        )}
        {canDraw && (
          <button
            type="button"
            className="tv-button"
            aria-pressed={settings.visualizer}
            onClick={() => setMusicTvSettings({ visualizer: !settings.visualizer })}
          >
            <AudioLines aria-hidden="true" />
            {t("web.music.tv.visualizer")}
          </button>
        )}
        <button
          type="button"
          className="tv-button"
          aria-pressed={settings.ambientWhenIdle}
          onClick={() => setMusicTvSettings({ ambientWhenIdle: !settings.ambientWhenIdle })}
        >
          {t("web.music.tv.ambientWhenIdle")}
        </button>
        <button
          type="button"
          className="tv-button tv-button-round"
          aria-label={t("web.music.tv.closeAmbient")}
          onClick={() => void navigate(MUSIC_TV_PATH)}
          data-tv-default=""
        >
          <X aria-hidden="true" />
        </button>
      </div>
      <div aria-hidden="true" className="tv-ambient-progress">
        <div style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

/** Under a browse screen: what plays, and the way back to it. */
function TvStrip({ track, playback }: MusicPlayerViewProps) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="tv-strip-bar"
      aria-label={t("web.music.tv.backToNowPlaying", { title: track.title })}
      onClick={() => void navigate(MUSIC_TV_PATH)}
    >
      <span className="tv-track-cover">
        <TvArt url={track.posterUrl} title={trackCoverTitle(track)} />
      </span>
      <span style={{ display: "grid", minWidth: 0, flex: 1 }}>
        <span dir="auto" className="tv-truncate" style={{ fontWeight: 700 }}>
          {track.title}
        </span>
        {track.artist && (
          <span dir="auto" className="tv-muted tv-truncate">
            {track.artist}
          </span>
        )}
      </span>
      <span dir="ltr" className="tv-muted">
        {formatTime(playback.currentTime)}
      </span>
    </button>
  );
}

/**
 * The player's views in the television frame, drawn into the slot the frame
 * leaves for them: now playing, lyrics or the ambient view across the whole
 * screen, or a line under a browse screen.
 */
export default function MusicTvStage(props: MusicPlayerViewProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const stage = useTvSlot("stage");
  const strip = useTvSlot("strip");
  const screen = pathname.slice(MUSIC_TV_PATH.length).replace(/^\//, "");

  // The lyrics screen of a track that has none is now playing.
  const lost = screen === "lyrics" && !props.lyrics;
  useEffect(() => {
    if (lost) void navigate(MUSIC_TV_PATH, { replace: true });
  }, [lost, navigate]);

  if (stage) {
    const view =
      screen === "ambient" ? (
        <TvAmbient {...props} />
      ) : screen === "lyrics" && props.lyrics ? (
        <TvLyrics {...props} />
      ) : (
        <TvNowPlaying {...props} />
      );
    return createPortal(view, stage);
  }
  return strip ? createPortal(<TvStrip {...props} />, strip) : null;
}
