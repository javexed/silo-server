import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { LayoutGrid, Maximize, Music } from "lucide-react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";

import MusicRemoteBridge from "@/components/music/MusicRemoteBridge";
import { RouteLoading } from "@/components/RouteLoading";
import { useVisualizerPackList } from "@/hooks/queries/musicVisualizerPacks";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { MUSIC_TV_PATH, musicTvHref } from "@/lib/music/app";
import { guessMusicTvName, useMusicTvSettings } from "@/lib/music/tvSettings";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { MusicAppLibraryContext, useMusicAppLibraries } from "../musicLibraryChoice";
import { setTvSlot } from "./tvSlots";
import { useMusicScreen } from "./useMusicScreen";
import { useTvNavigation } from "./useTvNavigation";

import "./musicTv.css";

const TvBrowse = lazy(() => import("./TvBrowse"));
const TvAlbum = lazy(() => import("./TvCollections").then((m) => ({ default: m.TvAlbum })));
const TvArtist = lazy(() => import("./TvCollections").then((m) => ({ default: m.TvArtist })));
const TvPlaylist = lazy(() => import("./TvCollections").then((m) => ({ default: m.TvPlaylist })));
const TvLiked = lazy(() => import("./TvCollections").then((m) => ({ default: m.TvLiked })));

// The slots the player's views are drawn into. One function each for as long
// as the page lives: a new one on every render would empty and fill the slot
// each time, and take the focus out of the view.
const stageSlot = (element: HTMLDivElement | null) => setTvSlot("stage", element);
const stripSlot = (element: HTMLDivElement | null) => setTvSlot("strip", element);

/** A pointer that has not moved for this long is hidden. */
const POINTER_REST_MS = 3000;

/** Hides the pointer of a laptop that feeds a television while it rests. */
function usePointerRest(): boolean {
  const [resting, setResting] = useState(false);
  useEffect(() => {
    let timer = 0;
    const moved = () => {
      setResting(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setResting(true), POINTER_REST_MS);
    };
    window.addEventListener("pointermove", moved);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", moved);
    };
  }, []);
  return resting;
}

/**
 * Keeps the screen awake while music plays on it, where the browser can: a
 * television should not dim over the cover of a record that is playing.
 */
function useAwakeWhile(playing: boolean) {
  useEffect(() => {
    if (!playing || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      void navigator.wakeLock.request("screen").then(
        (sentinel) => {
          if (over) void sentinel.release();
          else lock = sentinel;
        },
        () => {
          // Refused, as on battery saver: the screen follows its own timer.
        },
      );
    };
    // A lock is dropped when the page is hidden; take it again when it shows.
    document.addEventListener("visibilitychange", acquire);
    acquire();
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [playing]);
}

/** What the screen shows while nothing is queued: how to get music onto it. */
function TvIdle({ name, ready, relayed }: { name: string; ready: boolean; relayed: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const canFill =
    document.fullscreenEnabled && !window.matchMedia("(display-mode: fullscreen)").matches;
  const [filled, setFilled] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const changed = () => setFilled(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  return (
    <div className="tv-idle">
      <span
        aria-hidden="true"
        className="bg-primary text-primary-foreground"
        style={{
          display: "flex",
          width: "5em",
          height: "5em",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "1.2em",
        }}
      >
        <Music style={{ width: "2.6em", height: "2.6em" }} />
      </span>
      <h1 className="tv-heading">{t("web.music.tv.idleTitle")}</h1>
      {relayed && <p className="tv-muted">{t("web.music.tv.idleBody", { name })}</p>}
      {!ready && <p>{t("web.music.tv.pressAKey")}</p>}
      <div className="tv-row" style={{ justifyContent: "center" }}>
        <button
          type="button"
          className="tv-button"
          data-tv-default=""
          onClick={() => void navigate(musicTvHref("browse"))}
        >
          <LayoutGrid aria-hidden="true" />
          {t("web.music.tv.browse")}
        </button>
        {canFill && !filled && (
          <button
            type="button"
            className="tv-button"
            onClick={() => void document.documentElement.requestFullscreen().catch(() => {})}
          >
            <Maximize aria-hidden="true" />
            {t("web.music.tv.fullscreen")}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Silo Music for a television: the app's third frame, at /listen/tv. It
 * opens on now playing, large; browsing is a button away; every control is
 * reached with a remote's arrow keys and OK. While it is open it is a screen
 * of the music remote: the profile's other devices see it by name and can
 * play on it.
 */
export default function MusicTv() {
  const t = useT();
  useDocumentTitle(t("web.music.app.name"));
  const rootRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const { profile } = useCurrentProfile();
  const music = useMusicPlaybackController();
  const { library } = useMusicAppLibraries();
  const settings = useMusicTvSettings();
  const name =
    settings.name || guessMusicTvName(navigator.userAgent) || t("web.music.tv.defaultName");
  // Which visualizer packs the server has: asked once the profile is known.
  useVisualizerPackList(Boolean(profile));
  const { ready, relayed } = useMusicScreen(name);
  const pointerResting = usePointerRest();
  useAwakeWhile(Boolean(music?.playing));
  useTvNavigation(rootRef);

  // The queue left on this screen comes back once, standing where it was.
  const restoreQueue = music?.restoreQueue;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !restoreQueue || !profile) return;
    restored.current = true;
    restoreQueue();
  }, [profile, restoreQueue]);

  const nothingQueued = !music?.currentTrack;

  const screen = pathname.slice(MUSIC_TV_PATH.length).replace(/^\//, "");
  const onStage = screen === "" || screen === "lyrics" || screen === "ambient";

  return (
    <MusicAppLibraryContext.Provider value={library?.id ?? 0}>
      <MusicRemoteBridge />
      <div
        ref={rootRef}
        className="music-tv"
        data-pointer-idle={pointerResting || undefined}
        data-tv-screen={screen || "now-playing"}
      >
        {onStage ? (
          <>
            {/* The player draws now playing, lyrics and the ambient view here. */}
            <div ref={stageSlot} className="tv-stage" />
            {nothingQueued &&
              (screen === "" ? (
                <TvIdle name={name} ready={ready} relayed={relayed} />
              ) : (
                <Navigate to={MUSIC_TV_PATH} replace />
              ))}
          </>
        ) : (
          <>
            <main className="tv-screen">
              <Suspense fallback={<RouteLoading />}>
                <Routes>
                  <Route path="browse" element={<TvBrowse />} />
                  <Route path="albums/:id" element={<TvAlbum />} />
                  <Route path="artists/:id" element={<TvArtist />} />
                  <Route path="playlists/:id" element={<TvPlaylist />} />
                  <Route path="liked" element={<TvLiked />} />
                  <Route path="*" element={<Navigate to={MUSIC_TV_PATH} replace />} />
                </Routes>
              </Suspense>
            </main>
            {/* What plays, under the screen. */}
            <div ref={stripSlot} className="tv-strip" />
          </>
        )}
      </div>
    </MusicAppLibraryContext.Provider>
  );
}
