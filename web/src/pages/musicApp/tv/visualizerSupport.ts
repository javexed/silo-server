import { useSyncExternalStore } from "react";

import {
  MUSIC_TV_VISUALIZER_STYLES,
  useMusicTvSettings,
  type MusicTvVisualizerStyle,
} from "@/lib/music/tvSettings";
import { graphicsDevice, graphicsTier, subscribeGraphicsTier } from "./graphicsTier";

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

// Milkdrop needs WebGL 2, and Fluid a graphics card for the full styles
// (graphicsTier.ts). A Milkdrop that then fails all the same (no memory for
// its textures, a lost context, a chunk that did not load) is given up for as
// long as the page lives, and so is a Fluid.
let milkdropFailed = false;
let fluidFailed = false;
const listeners = new Set<() => void>();

/** Milkdrop did not come up, or stopped: the page draws without it from here on. */
export function giveUpMilkdrop(): void {
  if (milkdropFailed) return;
  milkdropFailed = true;
  for (const listener of listeners) listener();
}

/** Fluid did not come up, or lost its picture twice: the page draws without it from here on. */
export function giveUpFluid(): void {
  if (fluidFailed) return;
  fluidFailed = true;
  for (const listener of listeners) listener();
}

/** Milkdrop's two styles: the calm presets and the wild ones. */
export type MilkdropStyle = "milkdrop_calm" | "milkdrop";

export function isMilkdropStyle(style: string | null): style is MilkdropStyle {
  return style === "milkdrop_calm" || style === "milkdrop";
}

// One list for each answer, so that the same answer is the same list.
const LISTS = new Map<string, readonly MusicTvVisualizerStyle[]>();

/** The styles this browser can draw, in the order they are gone through. */
export function visualizerStyles(): readonly MusicTvVisualizerStyle[] {
  const milkdrop = !milkdropFailed && graphicsDevice().webgl2;
  const fluid = !fluidFailed && graphicsTier() === "full";
  const key = `${milkdrop}:${fluid}`;
  let list = LISTS.get(key);
  if (!list) {
    list = MUSIC_TV_VISUALIZER_STYLES.filter((style) =>
      isMilkdropStyle(style) ? milkdrop : style === "fluid" ? fluid : true,
    );
    LISTS.set(key, list);
  }
  return list;
}

/** {@link visualizerStyles}, re-rendering when a style is given up or the graphics tier changes. */
export function useVisualizerStyles(): readonly MusicTvVisualizerStyle[] {
  // The tier may be chosen by hand, in the settings: a change of them renders.
  useMusicTvSettings();
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    const stop = subscribeGraphicsTier(listener);
    return () => {
      listeners.delete(listener);
      stop();
    };
  }, visualizerStyles);
}

/**
 * The style drawn for the one chosen. A Fluid that cannot be drawn here is
 * Aurora, its nearest kin; any other is the first style there is.
 */
export function drawnVisualizerStyle(
  chosen: MusicTvVisualizerStyle,
  available: readonly MusicTvVisualizerStyle[],
): MusicTvVisualizerStyle {
  if (available.includes(chosen)) return chosen;
  if (chosen === "fluid" && available.includes("aurora")) return "aurora";
  return available[0] ?? "bars";
}

/** For tests: a page on which nothing was given up. */
export function resetVisualizerSupport(): void {
  milkdropFailed = false;
  fluidFailed = false;
}
