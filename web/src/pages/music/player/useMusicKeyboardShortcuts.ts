import { useContext, useEffect } from "react";
import { WatchPlaybackControllerContext } from "@/playback/watchPlaybackContext";
import type { MusicPlayback } from "./useMusicPlayback";

/** What the arrow keys seek by. */
export const MUSIC_SEEK_SECONDS = 10;

interface MusicKeyboardShortcutsOptions {
  playback: MusicPlayback;
  /** Whether the now-playing view is open. */
  expanded: boolean;
  onToggleExpanded: () => void;
  onCollapse: () => void;
  /**
   * In Silo Music the player is the app: ←/→ seek on every page,
   * Shift+←/→ change track, and L likes the track playing.
   */
  app?: { onToggleLike: () => void };
  /**
   * In Silo Music's television frame the arrow keys move the focus, Back
   * leaves a screen, and there is no view to expand: those keys are the
   * frame's. Play, pause and the track keys stay the player's.
   */
  tv?: boolean;
}

/**
 * Keyboard shortcuts for the music player, with the audiobook player's keys.
 * Active on every route while the player is mounted:
 *
 *   Space/K play-pause · M mute · N/P track · E expand/collapse
 *
 * and only while the now-playing view is open, since music plays on under the
 * pages the listener scrolls with the same keys:
 *
 *   ←/→ seek · ↑/↓ volume · Esc collapse
 *
 * In Silo Music, on every page: ←/→ seek · Shift+←/→ previous/next · L like.
 *
 * Inert while a video watch session exists: the video player owns these keys.
 */
export function useMusicKeyboardShortcuts({
  playback,
  expanded,
  onToggleExpanded,
  onCollapse,
  app,
  tv = false,
}: MusicKeyboardShortcutsOptions) {
  // Outside the provider (tests) the watch context is null, not an error.
  const watch = useContext(WatchPlaybackControllerContext);
  const videoSessionActive = watch?.state.request != null;
  const { volume, muted, togglePlay, skip, next, previous, setVolume, setMuted } = playback;

  useEffect(() => {
    if (videoSessionActive) return;

    function handleKeyDown(e: KeyboardEvent) {
      // A focused control (seek bar, volume slider, open menu) that already
      // handled the key wins; so does anything the user is typing into.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // A remote's own transport keys work wherever the focus is.
      switch (e.key) {
        case "MediaPlayPause":
          e.preventDefault();
          togglePlay();
          return;
        case "MediaTrackNext":
          e.preventDefault();
          next();
          return;
        case "MediaTrackPrevious":
          e.preventDefault();
          previous();
          return;
        case "MediaFastForward":
          e.preventDefault();
          skip(MUSIC_SEEK_SECONDS);
          return;
        case "MediaRewind":
          e.preventDefault();
          skip(-MUSIC_SEEK_SECONDS);
          return;
      }
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }
      // Space activates a focused button or link; never steal it.
      if (e.key === " " && target.closest("button, a, [role='button'], [role='slider']")) {
        return;
      }

      if (
        tv &&
        (e.key.startsWith("Arrow") || e.key === "Escape" || e.key === "e" || e.key === "E")
      ) {
        return;
      }
      const sideways = e.key === "ArrowLeft" || e.key === "ArrowRight";
      if (e.key.startsWith("Arrow") && !expanded && !(app && sideways)) return;
      // A focused slider, tab or menu item moves by the same keys.
      if (
        sideways &&
        !expanded &&
        target.closest("[role='slider'], [role='tab'], [role='menuitem'], [role='radio']")
      ) {
        return;
      }
      if (app && e.shiftKey && sideways) {
        e.preventDefault();
        if (e.key === "ArrowLeft") previous();
        else next();
        return;
      }
      if (app && (e.key === "l" || e.key === "L")) {
        e.preventDefault();
        app.onToggleLike();
        return;
      }

      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          skip(-MUSIC_SEEK_SECONDS);
          break;
        case "ArrowRight":
          e.preventDefault();
          skip(MUSIC_SEEK_SECONDS);
          break;
        case "ArrowUp":
          e.preventDefault();
          setVolume(Math.min(1, volume + 0.05));
          if (muted) setMuted(false);
          break;
        case "ArrowDown":
          e.preventDefault();
          setVolume(Math.max(0, volume - 0.05));
          break;
        case "m":
        case "M":
          e.preventDefault();
          setMuted(!muted);
          break;
        case "n":
        case "N":
          e.preventDefault();
          next();
          break;
        case "p":
        case "P":
          e.preventDefault();
          previous();
          break;
        case "e":
        case "E":
          e.preventDefault();
          onToggleExpanded();
          break;
        case "Escape":
          // Open popovers close themselves on Escape; collapse the view only
          // when nothing else is taking the key.
          if (expanded && !document.querySelector("[role='menu'], [role='dialog']")) {
            onCollapse();
          }
          break;
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    app,
    expanded,
    muted,
    next,
    onCollapse,
    onToggleExpanded,
    previous,
    setMuted,
    setVolume,
    skip,
    togglePlay,
    tv,
    videoSessionActive,
    volume,
  ]);
}
