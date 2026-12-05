import { useSyncExternalStore } from "react";

import { MUSIC_TV_VISUALIZER_STYLES, type MusicTvVisualizerStyle } from "@/lib/music/tvSettings";

/** An audio element in a browser that can hand out its sound as a stream. */
export type CapturingAudio = HTMLAudioElement & { captureStream?: () => MediaStream };

/** Whether this browser can listen in on an audio element without taking its sound. */
export function canVisualizeAudio(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.AudioContext === "function" &&
    typeof (HTMLMediaElement.prototype as CapturingAudio).captureStream === "function"
  );
}

// Milkdrop needs WebGL 2. Whether the browser has it is asked once; a
// Milkdrop that then fails all the same (no memory for its textures, a lost
// context, a chunk that did not load) is given up for as long as the page
// lives.
let webgl2: boolean | null = null;
let milkdropFailed = false;
const listeners = new Set<() => void>();

function hasWebgl2(): boolean {
  if (webgl2 !== null) return webgl2;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    webgl2 = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webgl2 = false;
  }
  return webgl2;
}

/** Milkdrop did not come up, or stopped: the page draws without it from here on. */
export function giveUpMilkdrop(): void {
  if (milkdropFailed) return;
  milkdropFailed = true;
  for (const listener of listeners) listener();
}

/** Milkdrop's two styles: the calm presets and the wild ones. */
export type MilkdropStyle = "milkdrop_calm" | "milkdrop";

export function isMilkdropStyle(style: string | null): style is MilkdropStyle {
  return style === "milkdrop_calm" || style === "milkdrop";
}

const ALL: readonly MusicTvVisualizerStyle[] = MUSIC_TV_VISUALIZER_STYLES;
const WITHOUT_MILKDROP = ALL.filter((style) => !isMilkdropStyle(style));

/** The styles this browser can draw, in the order they are gone through. */
export function visualizerStyles(): readonly MusicTvVisualizerStyle[] {
  return !milkdropFailed && hasWebgl2() ? ALL : WITHOUT_MILKDROP;
}

/** {@link visualizerStyles}, re-rendering when Milkdrop is given up. */
export function useVisualizerStyles(): readonly MusicTvVisualizerStyle[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, visualizerStyles);
}

/** The style drawn for the one chosen: the first one when the chosen one cannot be drawn. */
export function drawnVisualizerStyle(
  chosen: MusicTvVisualizerStyle,
  available: readonly MusicTvVisualizerStyle[],
): MusicTvVisualizerStyle {
  return available.includes(chosen) ? chosen : (available[0] ?? "bars");
}

/** For tests: a page that has not asked about WebGL yet. */
export function resetVisualizerSupport(): void {
  webgl2 = null;
  milkdropFailed = false;
}
