import type { Rgb } from "./coverColors";

// What Particles HD and Flythrough, the full graphics tier's two styles
// after Fluid, have in common: the size of their canvas, the cover's colours
// on their way to a shader, and a level that follows the music.

/** A picture is drawn with the screen's own pixels up to this many lines. */
const MOST_LINES = 2160;

/** The canvas for a view of this size in the screen's own pixels: as large, up to `lines`. */
export function fullCanvasSize(
  width: number,
  height: number,
  lines = MOST_LINES,
): { width: number; height: number } {
  const scale = Math.min(1, lines / Math.max(1, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Takes the colours shown a step towards the ones wanted, `turn` (0 to 1) of
 * the way; a colour that was not shown yet is there at once.
 */
export function turnColors(shown: Rgb[], wanted: readonly Rgb[], turn: number): Rgb[] {
  const share = Math.min(1, Math.max(0, turn));
  for (let index = 0; index < wanted.length; index++) {
    const to = wanted[index]!;
    const from = shown[index] ?? to;
    shown[index] = [
      from[0] + (to[0] - from[0]) * share,
      from[1] + (to[1] - from[1]) * share,
      from[2] + (to[2] - from[2]) * share,
    ];
  }
  shown.length = wanted.length;
  return shown;
}

/** A shader gets this many colours: fewer are gone through again. */
export const PALETTE_COLORS = 4;

/**
 * The colours for a shader: {@link PALETTE_COLORS} of them, each as `stride`
 * numbers from 0 to 1 of which the first three are the colour. `colors` is
 * not empty.
 */
export function fillPalette(colors: readonly Rgb[], into: Float32Array, stride: 3 | 4): void {
  for (let index = 0; index < PALETTE_COLORS; index++) {
    const color = colors[index % colors.length]!;
    into[index * stride] = color[0] / 255;
    into[index * stride + 1] = color[1] / 255;
    into[index * stride + 2] = color[2] / 255;
  }
}

/** The colours, for whoever looks: each as the three of its colour. */
export const colorsSaid = (colors: readonly Rgb[]) =>
  colors.map((color) => color.map((part) => Math.round(part)).join(",")).join(" ");

/** How fast a level follows the sound up, and down, a second. */
const RISE = 9;
const FALL = 2.4;

/** A level on its way to what is heard: up fast, down slowly, by the second and not by the frame. */
export function followLevel(level: number, heard: number, dt: number): number {
  const rate = heard > level ? RISE : FALL;
  return level + (heard - level) * (1 - Math.exp(-rate * Math.max(0, dt)));
}

/** A frame counts for this long at most: one that came late is not a leap. */
export const LONGEST_FRAME = 1 / 20;

/** A frame's worth of music for a full style. */
export interface FrameMusic {
  /** How long the frame is, in seconds. */
  dt: number;
  /** A beat fell in it. */
  beat: boolean;
  /** How loud the low end, the middle and the top are, each from 0 to 1. */
  bands: readonly [number, number, number];
}

/** The parts of the sound the styles go by: the low end is `bassLevel`'s. */
export const MIDDLE_HZ = [250, 2000] as const;
export const TOP_HZ = [2000, 8000] as const;
