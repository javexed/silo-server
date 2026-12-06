import { useSyncExternalStore } from "react";

import {
  MUSIC_TV_VISUALIZER_STYLES,
  useMusicTvSettings,
  type MusicTvVisualizerStyle,
} from "@/lib/music/tvSettings";
import {
  graphicsDevice,
  graphicsTier,
  subscribeGraphicsTier,
  webGpuForStyles,
} from "./graphicsTier";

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

// Milkdrop needs WebGL 2; Fluid, Particles HD and Flythrough a graphics card
// for the full styles (graphicsTier.ts), and Particles HD WebGPU on it. A
// style that then fails all the same (no memory for its textures, a context
// or a device lost twice, a chunk that did not load) is given up for as long
// as the page lives.

/** The styles of the full graphics tier. */
export type FullStyle = "fluid" | "particles_hd" | "flythrough";
const FULL_STYLES: readonly MusicTvVisualizerStyle[] = ["fluid", "particles_hd", "flythrough"];

let milkdropFailed = false;
const failed = new Set<FullStyle>();
const listeners = new Set<() => void>();

/** Milkdrop did not come up, or stopped: the page draws without it from here on. */
export function giveUpMilkdrop(): void {
  if (milkdropFailed) return;
  milkdropFailed = true;
  for (const listener of listeners) listener();
}

/** A full style did not come up, or lost its picture twice: the page draws without it from here on. */
export function giveUpStyle(style: FullStyle): void {
  if (failed.has(style)) return;
  failed.add(style);
  for (const listener of listeners) listener();
}

export const giveUpFluid = () => giveUpStyle("fluid");
export const giveUpParticlesHd = () => giveUpStyle("particles_hd");
export const giveUpFlythrough = () => giveUpStyle("flythrough");

/** Milkdrop's two styles: the calm presets and the wild ones. */
export type MilkdropStyle = "milkdrop_calm" | "milkdrop";

export function isMilkdropStyle(style: string | null): style is MilkdropStyle {
  return style === "milkdrop_calm" || style === "milkdrop";
}

/** What a browser has for the styles that are not drawn everywhere. */
export interface StyleMeans {
  /** WebGL 2, and Milkdrop not given up. */
  milkdrop: boolean;
  /** The full graphics tier. */
  full: boolean;
  /** WebGPU on a graphics card. */
  webgpu: boolean;
  /** The full styles given up on this page. */
  failed: ReadonlySet<string>;
}

/**
 * Whether a style is offered: Milkdrop with WebGL 2; Fluid and Flythrough on
 * the full tier; Particles HD there with WebGPU; the others everywhere.
 */
export function styleOffered(style: MusicTvVisualizerStyle, means: StyleMeans): boolean {
  if (isMilkdropStyle(style)) return means.milkdrop;
  if (!FULL_STYLES.includes(style)) return true;
  if (!means.full || means.failed.has(style)) return false;
  return style !== "particles_hd" || means.webgpu;
}

// One list for each answer, so that the same answer is the same list.
const LISTS = new Map<string, readonly MusicTvVisualizerStyle[]>();

/** The styles this browser can draw, in the order they are gone through. */
export function visualizerStyles(): readonly MusicTvVisualizerStyle[] {
  const means: StyleMeans = {
    milkdrop: !milkdropFailed && graphicsDevice().webgl2,
    full: graphicsTier() === "full",
    webgpu: webGpuForStyles(),
    failed,
  };
  const key = `${means.milkdrop}:${means.full}:${means.webgpu}:${[...failed].sort().join()}`;
  let list = LISTS.get(key);
  if (!list) {
    list = MUSIC_TV_VISUALIZER_STYLES.filter((style) => styleOffered(style, means));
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
 * The style drawn for the one chosen. A full style that cannot be drawn here
 * is Aurora, which fills the screen with the cover's colours as they do and
 * is drawn everywhere; any other is the first style there is.
 */
export function drawnVisualizerStyle(
  chosen: MusicTvVisualizerStyle,
  available: readonly MusicTvVisualizerStyle[],
): MusicTvVisualizerStyle {
  if (available.includes(chosen)) return chosen;
  if (FULL_STYLES.includes(chosen) && available.includes("aurora")) return "aurora";
  return available[0] ?? "bars";
}

/** For tests: a page on which nothing was given up. */
export function resetVisualizerSupport(): void {
  milkdropFailed = false;
  failed.clear();
}

/** Whether a style covers the whole view: the collage under it would be drawn for nobody. */
export function coversTheView(style: MusicTvVisualizerStyle | null): boolean {
  return (
    isMilkdropStyle(style) ||
    style === "aurora" ||
    style === "lyric_video" ||
    (style !== null && FULL_STYLES.includes(style))
  );
}
