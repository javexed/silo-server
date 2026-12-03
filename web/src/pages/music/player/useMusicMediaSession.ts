import { useEffect, useRef } from "react";
import { trackAlbumTitle, type MusicTrack } from "@/lib/music/tracks";
import type { MusicPlayback } from "./useMusicPlayback";

/** What a headset's or lock screen's seek buttons move by when the system names no amount. */
const DEFAULT_SEEK_SECONDS = 10;

const ACTIONS = [
  "play",
  "pause",
  "stop",
  "previoustrack",
  "nexttrack",
  "seekto",
  "seekbackward",
  "seekforward",
] as const satisfies readonly MediaSessionAction[];

/**
 * Describes the playing track to the system (lock screen, media keys, headset
 * buttons, the browser's media hub) and takes its transport commands.
 */
export function useMusicMediaSession(track: MusicTrack | null, playback: MusicPlayback) {
  // Read through a ref so the system-facing handlers are installed once, not
  // on every time update.
  const playbackRef = useRef(playback);
  useEffect(() => {
    playbackRef.current = playback;
  });

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    const installed: MediaSessionAction[] = [];
    const handlers: Record<(typeof ACTIONS)[number], MediaSessionActionHandler> = {
      play: () => playbackRef.current.play(),
      pause: () => playbackRef.current.pause(),
      stop: () => playbackRef.current.pause(),
      previoustrack: () => playbackRef.current.previous(),
      nexttrack: () => playbackRef.current.next(),
      seekto: (details) => {
        if (details.seekTime != null) playbackRef.current.seekTo(details.seekTime);
      },
      seekbackward: (details) =>
        playbackRef.current.skip(-(details.seekOffset ?? DEFAULT_SEEK_SECONDS)),
      seekforward: (details) =>
        playbackRef.current.skip(details.seekOffset ?? DEFAULT_SEEK_SECONDS),
    };
    for (const action of ACTIONS) {
      try {
        session.setActionHandler(action, handlers[action]);
        installed.push(action);
      } catch {
        // A browser can expose MediaSession without implementing this action.
      }
    }
    return () => {
      for (const action of installed) session.setActionHandler(action, null);
      session.metadata = null;
      session.playbackState = "none";
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    if (!track || typeof MediaMetadata === "undefined") return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist ?? "",
      album: trackAlbumTitle(track),
      // The system fetches artwork itself, outside the page, so the URL is absolute.
      artwork: track.posterUrl
        ? [{ src: new URL(track.posterUrl, window.location.href).href }]
        : [],
    });
  }, [track]);

  const { playing, duration } = playback;
  // Whole seconds: the system runs its own clock between updates.
  const position = Math.floor(playback.currentTime);
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    session.playbackState = playing ? "playing" : "paused";
    if (!(duration > 0) || typeof session.setPositionState !== "function") return;
    try {
      session.setPositionState({ duration, position: Math.min(position, duration) });
    } catch {
      // A position the browser rejects leaves its own estimate in place.
    }
  }, [duration, playing, position]);
}
