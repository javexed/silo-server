import { useSyncExternalStore } from "react";

import {
  MUSIC_TV_VISUALIZER_STYLES,
  useMusicTvSettings,
  type MusicTvVisualizerStyle,
} from "@/lib/music/tvSettings";
import {
  isVisualizerPackStyle,
  listedPackStyles,
  listedVisualizerPacks,
  packOfStyle,
  subscribeVisualizerPacks,
} from "@/lib/music/visualizerPacks";
import {
  graphicsDevice,
  graphicsTier,
  subscribeGraphicsTier,
  webGpuForStyles,
} from "./graphicsTier";
import { packOffered } from "./packHost";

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
// as the page lives. A style that is a visualizer pack (visualizerPacks.ts)
// is offered by what its manifest asks for, and given up the same way when
// its frame does not come up, says it failed, or stops drawing.

/** The styles of the full graphics tier. */
export type FullStyle = "fluid" | "particles_hd" | "flythrough";
const FULL_STYLES: readonly MusicTvVisualizerStyle[] = ["fluid", "particles_hd", "flythrough"];

let milkdropFailed = false;
const failed = new Set<string>();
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

/** A pack's style did not come up, failed, or stopped drawing: the page draws without it from here on. */
export function giveUpPack(style: string): void {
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
  /** The full styles and the packs' styles given up on this page. */
  failed: ReadonlySet<string>;
  /** WebGL 2, whatever became of Milkdrop: what a pack may need. Milkdrop's answer where it is not said. */
  webgl2?: boolean;
}

/**
 * Whether a style is offered: Milkdrop with WebGL 2; Fluid and Flythrough on
 * the full tier; Particles HD there with WebGPU; a pack's by its manifest,
 * and not at all when the pack is not there; the others everywhere.
 */
export function styleOffered(style: MusicTvVisualizerStyle, means: StyleMeans): boolean {
  if (isMilkdropStyle(style)) return means.milkdrop;
  const pack = packOfStyle(style);
  if (pack) {
    return (
      !means.failed.has(style) &&
      packOffered(pack, {
        webgl2: means.webgl2 ?? means.milkdrop,
        full: means.full,
        webgpu: means.webgpu,
      })
    );
  }
  if (!MUSIC_TV_VISUALIZER_STYLES.includes(style as never)) return false;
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
    webgl2: graphicsDevice().webgl2,
  };
  // The packs' styles after the app's own, in the server's order.
  const all: readonly MusicTvVisualizerStyle[] = [
    ...MUSIC_TV_VISUALIZER_STYLES,
    ...listedPackStyles(),
  ];
  const offered = all.filter((style) => styleOffered(style, means));
  const key = offered.join();
  let list = LISTS.get(key);
  if (!list) {
    if (LISTS.size > 200) LISTS.clear();
    list = offered;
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
    const stopPacks = subscribeVisualizerPacks(listener);
    return () => {
      listeners.delete(listener);
      stop();
      stopPacks();
    };
  }, visualizerStyles);
}

/**
 * The style drawn for the one chosen. A full style that cannot be drawn here
 * is Aurora, which fills the screen with the cover's colours as they do and
 * is drawn everywhere, and so is a pack of the full tier; any other is the
 * first style there is.
 */
export function drawnVisualizerStyle(
  chosen: MusicTvVisualizerStyle,
  available: readonly MusicTvVisualizerStyle[],
): MusicTvVisualizerStyle {
  if (available.includes(chosen)) return chosen;
  const full = FULL_STYLES.includes(chosen) || packOfStyle(chosen)?.tier === "full";
  if (full && available.includes("aurora")) return "aurora";
  return available[0] ?? "bars";
}

/**
 * Whether the style chosen is a pack's that the server has not been heard on
 * yet: the view waits a moment with its picture then, where it would
 * otherwise draw another style first.
 */
export function awaitsPackList(chosen: MusicTvVisualizerStyle): boolean {
  return isVisualizerPackStyle(chosen) && listedVisualizerPacks() === null;
}

/** For tests: a page on which nothing was given up. */
export function resetVisualizerSupport(): void {
  milkdropFailed = false;
  failed.clear();
}

/** Whether a style covers the whole view: the collage under it would be drawn for nobody. */
export function coversTheView(style: MusicTvVisualizerStyle | null): boolean {
  const pack = style === null ? null : packOfStyle(style);
  if (pack) return pack.coversView;
  return (
    isMilkdropStyle(style) ||
    style === "aurora" ||
    style === "lyric_video" ||
    (style !== null && FULL_STYLES.includes(style))
  );
}
