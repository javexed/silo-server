import {
  VISUALIZER_PACK_PROTOCOL,
  type VisualizerPack,
  type VisualizerPackNeed,
} from "@/lib/music/visualizerPacks";
import { frameWatchdog, graphicsTestHook, LATE_FRAME_COST_MS } from "./graphicsTier";

// The television's side of the pack protocol, apart from the frame itself
// (TvPack.tsx): what a pack may say, read with suspicion, and the watch over
// its frames. A pack is somebody else's code. Nothing it sends is trusted
// beyond its shape, and nothing it sends is ever run, set as markup or used
// as an address.

/** What a pack says to the television. */
export type PackMessage =
  /** The helper is loaded: the television answers with init, track and lyrics. */
  | { type: "hello" }
  /** The pack can draw: frames are sent from here on. */
  | { type: "ready" }
  /** A frame was drawn; `cost` in milliseconds, with the graphics card's when `measured`. */
  | { type: "drawn"; frame: number; cost: number; measured: boolean }
  /** The pack cannot go on. */
  | { type: "error"; message: string }
  /**
   * The scene the pack shows, by the name it gives it, or null; whether it
   * has another; what it is hidden by and whether it can be now (null for a
   * pack that hides none); whether its name is to be shown when it changes.
   */
  | {
      type: "scene";
      name: string | null;
      canNext: boolean;
      key: string | null;
      canHide: boolean;
      announce: boolean;
    };

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A message of a pack, or null for anything that is not one. */
export function readPackMessage(data: unknown): PackMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as Record<string, unknown>;
  if (message.silo !== VISUALIZER_PACK_PROTOCOL) return null;
  switch (message.type) {
    case "hello":
    case "ready":
      return { type: message.type };
    case "drawn":
      if (!finite(message.frame) || !finite(message.cost) || message.cost < 0) return null;
      return {
        type: "drawn",
        frame: message.frame,
        cost: Math.min(message.cost, 60_000),
        measured: message.measured === true,
      };
    case "error":
      return {
        type: "error",
        message: typeof message.message === "string" ? message.message.slice(0, 500) : "",
      };
    case "scene":
      if (message.name !== null && typeof message.name !== "string") return null;
      return {
        type: "scene",
        name: message.name === null ? null : message.name.slice(0, 80),
        canNext: message.canNext !== false,
        key:
          typeof message.key === "string" && message.key !== "" ? message.key.slice(0, 200) : null,
        canHide: message.canHide === true,
        announce: message.announce !== false,
      };
    default:
      return null;
  }
}

/** What a browser has for a pack. */
export interface PackMeans {
  webgl2: boolean;
  /** The full graphics tier. */
  full: boolean;
  /** WebGPU on a graphics card. */
  webgpu: boolean;
}

/**
 * Whether a pack is offered: on the tier it asks for, and with what it draws
 * with. A 2D canvas is everywhere.
 */
export function packOffered(
  pack: Pick<VisualizerPack, "needs" | "tier">,
  means: PackMeans,
): boolean {
  if (pack.tier === "full" && !means.full) return false;
  const has: Record<VisualizerPackNeed, boolean> = {
    "2d": true,
    webgl2: means.webgl2,
    webgpu: means.webgpu,
  };
  return pack.needs.every((need) => has[need] === true);
}

/**
 * Watches the frames a pack says it drew, by when they come
 * (`frameWatchdog`, graphicsTier.ts) and what they cost. A pack's frame is
 * drawn elsewhere, so what it cost cannot be asked on the spot: when the frames have come late for a few seconds,
 * `ask` has the pack measure its next frame, and that frame's answer
 * decides. A frame that did cost that much steps the pack down to its next
 * level of quality (`change`), or past its last (`change(null)`); one that
 * cost little is a screen that asks for few frames, and the watch ends.
 */
export function packWatch(
  levels: number,
  ask: () => void,
  change: (level: number | null) => void,
  late: (now: number) => boolean = frameWatchdog(),
): (now: number, drawn: { cost: number; measured: boolean }) => void {
  let level = 0;
  let over = false;
  let asked = false;
  let clock = 0;
  return (now, drawn) => {
    if (over) return;
    // For the browser checks: frames that are said to have taken this long.
    const feigned = graphicsTestHook().frameMs;
    clock = feigned === undefined ? now : clock + feigned;
    if (!asked) {
      if (!late(clock)) return;
      if (feigned === undefined) {
        asked = true;
        ask();
        return;
      }
    } else if (!drawn.measured) {
      return;
    }
    asked = false;
    if ((feigned ?? drawn.cost) < LATE_FRAME_COST_MS) {
      over = true;
      return;
    }
    level += 1;
    if (level >= levels) over = true;
    change(level < levels ? level : null);
  };
}

/** A pack that has not said it can draw this long after its frame was made is given up. */
export const PACK_READY_MS = 12_000;
/** A pack that was sent frames and has drawn none for this long is given up. */
export const PACK_SILENT_MS = 6_000;
