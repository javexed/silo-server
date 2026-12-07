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

// Every style is a visualizer pack (visualizerPacks.ts), offered by what its
// manifest asks for: Milkdrop WebGL 2; Fluid, Particles HD and Flythrough a
// graphics card for the full styles (graphicsTier.ts), and Particles HD
// WebGPU on it. A pack that then fails all the same (its frame does not come
// up, it says it failed, or it stops drawing) is given up for as long as the
// page lives, with every style it draws.

const failed = new Set<string>();
const listeners = new Set<() => void>();

/** A pack did not come up, failed, or stopped drawing: the page draws without its styles from here on. */
export function giveUpPack(id: string): void {
  if (failed.has(id)) return;
  failed.add(id);
  for (const listener of listeners) listener();
}

/** What a browser has for the styles that are not drawn everywhere. */
export interface StyleMeans {
  webgl2: boolean;
  /** The full graphics tier. */
  full: boolean;
  /** WebGPU on a graphics card. */
  webgpu: boolean;
  /** The packs given up on this page, by id. */
  failed: ReadonlySet<string>;
}

/**
 * Whether a style is offered: its pack's manifest says what it is drawn
 * with and on which tier; a pack that is not there, or was given up, is not.
 */
export function styleOffered(style: MusicTvVisualizerStyle, means: StyleMeans): boolean {
  const pack = packOfStyle(style);
  return pack !== null && !means.failed.has(pack.id) && packOffered(pack, means);
}

// One list for each answer, so that the same answer is the same list.
const LISTS = new Map<string, readonly MusicTvVisualizerStyle[]>();

/** The styles this browser can draw, in the order they are gone through. */
export function visualizerStyles(): readonly MusicTvVisualizerStyle[] {
  const means: StyleMeans = {
    webgl2: graphicsDevice().webgl2,
    full: graphicsTier() === "full",
    webgpu: webGpuForStyles(),
    failed,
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
  const full = packOfStyle(chosen)?.tier === "full";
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
  failed.clear();
}

/** Whether a style covers the whole view: the collage under it would be drawn for nobody. */
export function coversTheView(style: MusicTvVisualizerStyle | null): boolean {
  return (style === null ? null : packOfStyle(style))?.coversView ?? false;
}
