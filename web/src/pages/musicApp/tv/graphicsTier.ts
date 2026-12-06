import { useSyncExternalStore } from "react";

import { musicTvSettings, useMusicTvSettings, type MusicTvGraphics } from "@/lib/music/tvSettings";
import { storage } from "@/utils/storage";

// What this screen's graphics card is good for: "light", the styles a
// television's small processor draws, or "full", for a desktop's card: Fluid,
// Flythrough, Particles HD, and Milkdrop at the screen's own size. It is
// decided in three steps. What the browser says of itself rules most devices
// out at once. A browser left over is asked for a WebGPU adapter, which
// Particles HD needs and which decides nothing else. Then the fluid is drawn off the screen for a
// second and a half and timed, once: the answer is kept in the browser by
// the card's name and the screen's size. While the full styles draw, their
// frames are watched, and a card that does not keep up is given less to do
// and, in the end, the light styles (qualityGuard). A choice made by hand in
// the ambient view comes before all of it.

export type GraphicsTier = "light" | "full";

/** What the browser says of the device it runs on. */
export interface GraphicsDevice {
  userAgent: string;
  /** The pointer is a finger, or a remote: coarse, and it cannot hover. */
  coarsePointer: boolean;
  /** `navigator.deviceMemory`, in gigabytes; undefined where the browser keeps it to itself. */
  deviceMemory: number | undefined;
  webgl2: boolean;
  /** WebGL 2 is there without the browser warning that it would be slow. */
  unhindered: boolean;
  /** The graphics card as WebGL names it; "" where it does not. */
  renderer: string;
  /** The screen, in its own pixels. */
  screen: { width: number; height: number };
}

/**
 * Why a device gets the light styles without being measured: a phone, a
 * tablet or a television's own browser; no WebGL 2; a pointer that is a
 * finger; little memory; WebGL the browser calls slow; WebGL drawn by the
 * processor.
 */
export type GraphicsExclusion = "device" | "webgl2" | "pointer" | "memory" | "caveat" | "software";

/** Android, which the Shield is, the other televisions' browsers, and phones. */
const SMALL_DEVICE =
  /Android|Mobi|Tizen|Web0S|webOS|CrKey|BRAVIA|SMART-TV|SmartTV|\bAFT[A-Z0-9]+\b|iPad|iPhone/i;
/** Graphics drawn by the processor, by the names WebGL and WebGPU give them. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;
/** At this much memory or less a device is not a desktop with a graphics card. */
const SMALL_MEMORY_GB = 4;

export function graphicsExclusion(device: GraphicsDevice): GraphicsExclusion | null {
  if (SMALL_DEVICE.test(device.userAgent)) return "device";
  if (!device.webgl2) return "webgl2";
  if (device.coarsePointer) return "pointer";
  if (device.deviceMemory !== undefined && device.deviceMemory <= SMALL_MEMORY_GB) return "memory";
  if (!device.unhindered) return "caveat";
  if (SOFTWARE_RENDERER.test(device.renderer)) return "software";
  return null;
}

/**
 * Whether the full styles may be asked for by hand all the same: never on a
 * television or a phone, and not where they could not be drawn at all.
 */
export function graphicsOverridable(exclusion: GraphicsExclusion | null): boolean {
  return exclusion !== "device" && exclusion !== "webgl2";
}

/** What a WebGPU adapter says of itself, as far as the browser lets it. */
export interface WebGpuAdapterInfo {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

/**
 * What asking for a WebGPU adapter came to: none, one that draws on the
 * processor, or one to use. The adapter's words are only read for what rules
 * it out; a browser may leave them all empty.
 */
export type WebGpuVerdict = "none" | "software" | "adapter";

export function webGpuVerdict(info: WebGpuAdapterInfo | null): WebGpuVerdict {
  if (!info) return "none";
  const said = [info.vendor, info.architecture, info.device, info.description].join(" ");
  return SOFTWARE_RENDERER.test(said) ? "software" : "adapter";
}

/**
 * The fluid's frames have to be drawn in this long, all but one in twenty,
 * for the full styles: half of a frame at sixty a second, which leaves the
 * other half to the page and to a picture that costs more than the fluid. A
 * desktop's integrated graphics measured 9.5 ms on a screen of 1080 lines and
 * a middling card 4 ms.
 */
export const FULL_FRAME_MS = 8;

/** The time under which `share` of the times lie. */
export function percentile(times: readonly number[], share: number): number {
  if (times.length === 0) return Infinity;
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)]!;
}

/**
 * Whether WebGPU is there for a style: an adapter that is a graphics card.
 * One that draws on the processor is none, but for the browser checks, which
 * may ask for it to be taken (`software`).
 */
export function webGpuUsable(verdict: WebGpuVerdict, software = false): boolean {
  return verdict === "adapter" || (software && verdict === "software");
}

/** The tier for the frame times measured; no times, as when the fluid could not be drawn, is light. */
export function measuredTier(times: readonly number[]): { tier: GraphicsTier; p95: number | null } {
  if (times.length === 0) return { tier: "light", p95: null };
  const p95 = percentile(times, 0.95);
  return { tier: p95 < FULL_FRAME_MS ? "full" : "light", p95: Math.round(p95 * 100) / 100 };
}

/** What was found out about a card on a screen, as it is kept. */
export interface GraphicsRecord {
  key: string;
  tier: GraphicsTier;
  /** Measured before drawing, or given up by the watch over the frames while drawing. */
  reason: "benchmark" | "watchdog";
  /** The measured frame time, in milliseconds; null when nothing could be drawn. */
  p95: number | null;
  webgpu: WebGpuVerdict;
  at: number;
}

/** What a record is kept under: another card, or another screen, is measured anew. */
export function graphicsCacheKey(device: Pick<GraphicsDevice, "renderer" | "screen">): string {
  return `1|${device.renderer || "unnamed"}|${device.screen.width}x${device.screen.height}`;
}

export function parseGraphicsRecord(raw: string | null, key: string): GraphicsRecord | null {
  try {
    const kept = JSON.parse(raw ?? "null") as Partial<GraphicsRecord> | null;
    if (!kept || typeof kept !== "object" || kept.key !== key) return null;
    if (kept.tier !== "light" && kept.tier !== "full") return null;
    return {
      key,
      tier: kept.tier,
      reason: kept.reason === "watchdog" ? "watchdog" : "benchmark",
      p95: typeof kept.p95 === "number" ? kept.p95 : null,
      webgpu: kept.webgpu === "adapter" || kept.webgpu === "software" ? kept.webgpu : "none",
      at: typeof kept.at === "number" ? kept.at : 0,
    };
  } catch {
    return null;
  }
}

/**
 * The tier, and whether the card has yet to be measured for it. A device that
 * cannot be asked for the full styles is light whatever was chosen; then the
 * choice made by hand; then the other reasons a device is not measured; then
 * what was measured before. A card not measured yet is light until it is.
 */
export function decideGraphicsTier({
  choice,
  exclusion,
  record,
}: {
  choice: MusicTvGraphics;
  exclusion: GraphicsExclusion | null;
  record: GraphicsRecord | null;
}): { tier: GraphicsTier; measure: boolean } {
  if (!graphicsOverridable(exclusion)) return { tier: "light", measure: false };
  if (choice !== "auto") return { tier: choice, measure: false };
  if (exclusion) return { tier: "light", measure: false };
  if (record) return { tier: record.tier, measure: false };
  return { tier: "light", measure: true };
}

/** A frame this long after the one before came late. */
const SLOW_FRAME_MS = 20;
/** Frames are judged this long at a time, and are slow when this share of them came late. */
const WATCH_MS = 4000;
const SLOW_SHARE = 0.8;
/** After a gap this long the picture was paused or hidden: the watch starts over. */
const WATCH_GAP_MS = 1000;
/** Late frames are the card's doing when one of them took this long to draw. */
export const LATE_FRAME_COST_MS = 12;

/**
 * Watches when frames come: true once they have come late for `watchMs` on
 * end, after which it starts over.
 */
export function frameWatchdog({
  slowMs = SLOW_FRAME_MS,
  watchMs = WATCH_MS,
  share = SLOW_SHARE,
} = {}): (now: number) => boolean {
  let last = -Infinity;
  let since = 0;
  let frames = 0;
  let slow = 0;
  return (now) => {
    const took = now - last;
    last = now;
    if (took > WATCH_GAP_MS || took < 0) {
      since = now;
      frames = 0;
      slow = 0;
      return false;
    }
    frames += 1;
    if (took > slowMs) slow += 1;
    if (now - since < watchMs) return false;
    const late = slow >= frames * share;
    since = now;
    frames = 0;
    slow = 0;
    return late;
  };
}

/**
 * Keeps a full style within what the card manages. `frame` is told of each
 * frame after it was drawn; `cost` then draws what is still on its way and
 * says how long the frame took in all. When frames have come late for a few
 * seconds and the frame did cost that much, `change` is called with the next
 * lower of the style's `levels` of quality, and with null when there is none
 * left. Frames that come late though they cost little are a screen that asks
 * for few of them, and nothing to act on: the watch ends there.
 */
export function qualityGuard(
  levels: number,
  change: (level: number | null) => void,
  late: (now: number) => boolean = frameWatchdog(),
): (now: number, cost: () => number) => void {
  let level = 0;
  let over = false;
  let clock = 0;
  return (now, cost) => {
    if (over) return;
    // For the browser checks: frames that are said to have taken this long.
    const feigned = graphicsTestHook().frameMs;
    clock = feigned === undefined ? now : clock + feigned;
    if (!late(clock)) return;
    if ((feigned ?? cost()) < LATE_FRAME_COST_MS) {
      over = true;
      return;
    }
    level += 1;
    if (level >= levels) over = true;
    change(level < levels ? level : null);
  };
}

/**
 * For the browser checks, which run where WebGL is drawn by the processor:
 * `window.__siloTvGraphics`, which nothing in the app sets. `ignoreExclusions`
 * has such a browser measured like a desktop (a television or a phone stays
 * ruled out); `frameMs` has the watch over the frames take each for that
 * long; `softwareWebGpu` takes a WebGPU adapter that draws on the processor
 * for a card's; `timed` has Particles HD and Flythrough wait for each frame
 * and say in `data-cost` what it took; `device` is handed the WebGPU device
 * Particles HD draws with, to take it away.
 */
export interface GraphicsTestHook {
  ignoreExclusions?: boolean;
  frameMs?: number;
  softwareWebGpu?: boolean;
  timed?: boolean;
  device?: (device: unknown) => void;
}

export function graphicsTestHook(): GraphicsTestHook {
  const hook =
    typeof window === "undefined"
      ? undefined
      : (window as { __siloTvGraphics?: GraphicsTestHook }).__siloTvGraphics;
  return hook ?? {};
}

// --- this browser

let probed: GraphicsDevice | null = null;

/** Asks the browser, once: two WebGL contexts are made for it and given back. */
export function graphicsDevice(): GraphicsDevice {
  if (probed) return probed;
  let webgl2 = false;
  let unhindered = false;
  let renderer = "";
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) {
      webgl2 = true;
      const names = gl.getExtension("WEBGL_debug_renderer_info");
      const named: unknown = names ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL) : "";
      renderer = typeof named === "string" ? named : "";
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      const sure = document
        .createElement("canvas")
        .getContext("webgl2", { failIfMajorPerformanceCaveat: true });
      unhindered = sure !== null;
      sure?.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // No WebGL to speak of.
  }
  const ratio = window.devicePixelRatio || 1;
  probed = {
    userAgent: navigator.userAgent,
    coarsePointer:
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse) and (hover: none)").matches,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    webgl2,
    unhindered,
    renderer,
    screen: {
      width: Math.round(window.screen.width * ratio),
      height: Math.round(window.screen.height * ratio),
    },
  };
  return probed;
}

/** Why this browser is not measured, if it is not. */
function exclusionHere(): GraphicsExclusion | null {
  const exclusion = graphicsExclusion(graphicsDevice());
  return graphicsTestHook().ignoreExclusions && graphicsOverridable(exclusion) ? null : exclusion;
}

const listeners = new Set<() => void>();
let record: GraphicsRecord | null | undefined;
let measuring = false;
// What asking for a WebGPU adapter came to on this page, once it was asked.
let webGpuAsked: WebGpuVerdict | undefined;
let webGpuAsking: Promise<WebGpuVerdict> | null = null;

function recordHere(): GraphicsRecord | null {
  if (record === undefined) {
    record = parseGraphicsRecord(
      storage.get(storage.KEYS.MUSIC_TV_GRAPHICS),
      graphicsCacheKey(graphicsDevice()),
    );
  }
  return record;
}

function keep(next: GraphicsRecord | null): void {
  record = next;
  if (next) storage.set(storage.KEYS.MUSIC_TV_GRAPHICS, JSON.stringify(next));
  else storage.remove(storage.KEYS.MUSIC_TV_GRAPHICS);
  for (const listener of listeners) listener();
}

function decided(): { tier: GraphicsTier; measure: boolean } {
  const exclusion = exclusionHere();
  // A device that is ruled out has no record to read.
  return decideGraphicsTier({
    choice: musicTvSettings().graphics,
    exclusion,
    record: exclusion ? null : recordHere(),
  });
}

/** What this screen's card is asked for now. */
export function graphicsTier(): GraphicsTier {
  return decided().tier;
}

/** Whether the choice between the tiers is this screen's to make. */
export function canChooseGraphics(): boolean {
  return graphicsOverridable(graphicsExclusion(graphicsDevice()));
}

/** A WebGPU adapter as browsers have handed it out: what it says of itself as a field, or before that as a call. */
interface WebGpuAdapter {
  info?: WebGpuAdapterInfo;
  requestAdapterInfo?: () => Promise<WebGpuAdapterInfo>;
}

async function webGpuHere(): Promise<WebGpuVerdict> {
  try {
    const gpu = (
      navigator as {
        gpu?: { requestAdapter(options: object): Promise<WebGpuAdapter | null> };
      }
    ).gpu;
    const adapter = (await gpu?.requestAdapter({ powerPreference: "high-performance" })) ?? null;
    if (!adapter) return "none";
    return webGpuVerdict(adapter.info ?? (await adapter.requestAdapterInfo?.()) ?? {});
  } catch {
    return "none";
  }
}

/** Asks for the adapter once a page; whoever draws by the answer is told when it is there. */
function askWebGpu(): Promise<WebGpuVerdict> {
  webGpuAsking ??= webGpuHere().then((verdict) => {
    webGpuAsked = verdict;
    for (const listener of listeners) listener();
    return verdict;
  });
  return webGpuAsking;
}

/**
 * Whether Particles HD can be drawn here: the full tier, and WebGPU on a
 * graphics card. Until this page has asked for the adapter, the answer kept
 * with the card's record stands; a card made full by hand has none, and is
 * without WebGPU for the moment the asking takes.
 */
export function webGpuForStyles(): boolean {
  if (graphicsTier() !== "full") return false;
  return webGpuUsable(
    webGpuAsked ?? recordHere()?.webgpu ?? "none",
    graphicsTestHook().softwareWebGpu,
  );
}

/** The frame time the card was measured at, if it was: the heavier styles start by it. */
export function measuredFrameMs(): number | null {
  return exclusionHere() ? null : (recordHere()?.p95 ?? null);
}

/**
 * Measures the card, if that is still to be done: the ambient view asks when
 * it opens. The fluid's code is fetched for it, and drawn off the screen
 * between the page's own frames. A card that is full already, as kept or by
 * hand, is asked for its WebGPU adapter anew: a browser may have learned it,
 * or lost it, since the record was kept.
 */
export function measureGraphicsTier(): void {
  const { tier, measure } = decided();
  if (tier === "full") void askWebGpu();
  if (measuring || !measure) return;
  measuring = true;
  const device = graphicsDevice();
  void (async () => {
    let times: number[] = [];
    const webgpu = await askWebGpu();
    try {
      const { timeFluidFrames } = await import("./fluidSim");
      times = await timeFluidFrames(device.screen);
    } catch {
      // The code did not come, or the fluid could not be drawn: light.
    }
    measuring = false;
    keep({
      key: graphicsCacheKey(device),
      ...measuredTier(times),
      reason: "benchmark",
      webgpu,
      at: Date.now(),
    });
  })();
}

/** Auto, chosen by hand: what was found out before is forgotten, and the card measured again. */
export function forgetGraphicsRecord(): void {
  if (recordHere()) keep(null);
}

/**
 * A full style did not keep up at its lowest quality. Where the tier is the
 * measured one this screen is light from here on, and true; where the full
 * styles were asked for by hand they stay, and false.
 */
export function giveUpFullGraphics(): boolean {
  if (musicTvSettings().graphics !== "auto" || graphicsTier() !== "full") return false;
  keep({
    key: graphicsCacheKey(graphicsDevice()),
    tier: "light",
    reason: "watchdog",
    p95: recordHere()?.p95 ?? null,
    webgpu: recordHere()?.webgpu ?? "none",
    at: Date.now(),
  });
  return true;
}

export function subscribeGraphicsTier(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** {@link graphicsTier}, re-rendering when it is measured, given up or chosen. */
export function useGraphicsTier(): GraphicsTier {
  // The choice is a setting: a change of it renders, and the tier is read again.
  useMusicTvSettings();
  return useSyncExternalStore(subscribeGraphicsTier, graphicsTier);
}

/** For tests: a page that has not asked its browser yet. */
export function resetGraphicsTier(): void {
  probed = null;
  record = undefined;
  measuring = false;
  webGpuAsked = undefined;
  webGpuAsking = null;
}
