import type { SiloVis } from "../../../../internal/visualizerpacks/sdk/silo-vis";

// The sources of the visualizer packs that ship with the server
// (docs/architecture/music-visualizer-packs.md, "The packs that ship"). Each
// folder here is a pack: its manifest, its page, and a main.ts that
// scripts/build-visualizer-packs.mjs bundles, with what it imports, into the
// one script the page names. The packs talk to the television through the
// helper of the author's kit (internal/visualizerpacks/sdk/silo-vis.js),
// which their pages load first, as any pack's does.

export type {
  SiloVis,
  SiloVisColor,
  SiloVisFrame,
  SiloVisInit,
  SiloVisLyrics,
  SiloVisSize,
  SiloVisTrack,
  SiloVisView,
} from "../../../../internal/visualizerpacks/sdk/silo-vis";

/** The helper, which the pack's page loaded before the pack. */
export function siloVis(): SiloVis {
  return (window as unknown as { SiloVis: SiloVis }).SiloVis;
}

/**
 * For the browser checks, as in the app (graphicsTier.ts): a script that
 * runs in every frame before the pack may set `window.__siloTvGraphics`.
 * `softwareWebGpu` takes a WebGPU adapter that draws on the processor,
 * `timed` has a pack say in `data-cost` what each frame took, and `device`
 * is handed a WebGPU device to take away.
 */
export interface PackTestHook {
  softwareWebGpu?: boolean;
  timed?: boolean;
  device?: (device: unknown) => void;
}

export function packTestHook(): PackTestHook {
  return (window as { __siloTvGraphics?: PackTestHook }).__siloTvGraphics ?? {};
}

/**
 * The screen's pixels to a CSS pixel, as the television says it: a frame's
 * own `devicePixelRatio` is not always the page's (an emulated screen gives
 * a frame of another origin 1), and the app's is what the old styles used.
 */
export function pixelRatio(vis: SiloVis): number {
  return vis.state.size?.dpr || window.devicePixelRatio || 1;
}
