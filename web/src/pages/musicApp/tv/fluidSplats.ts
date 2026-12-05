import { auroraColors } from "./auroraPainters";
import type { Rgb } from "./coverColors";

// What the music does to the fluid. Three brushes wander slowly over the
// picture, one for the low end, one for the middle and one for the top of the
// sound; each lets ink into the water as loud as its part of the sound is,
// and pulls the water along its way. A beat drops more ink at a place of its
// own and pushes it off. Without sound nothing is put in, and the water comes
// to rest. All of it is slow: ink, not a strobe.

/** Ink and a push for the fluid (fluidSim.ts): the place from 0 to 1, from the left and the bottom. */
export interface FluidSplat {
  x: number;
  y: number;
  /** The push, in heights of the picture a second. */
  dx: number;
  dy: number;
  /** The ink, as light to add: each of the three from 0 to 1. */
  color: [number, number, number];
  /** How far it reaches: a share of the picture's height, squared. */
  radius: number;
}

/** A frame's worth of music. */
export interface FluidMusic {
  /** How long the frame is, in seconds. */
  dt: number;
  /** A beat fell in it. */
  beat: boolean;
  /** How loud the low end, the middle and the top are, each from 0 to 1. */
  bands: readonly [number, number, number];
  /** The cover's colours as inks (fluidColors): never empty. */
  colors: readonly Rgb[];
}

export const FLUID_BRUSHES = 3;
/** A part of the sound this quiet lets no ink in. */
const QUIET = 0.04;
/** The ink a brush lets in a second at its loudest, and the push it gives the water, a second. */
const BRUSH_INK = 2.4;
const BRUSH_PUSH = 1.2;
const BRUSH_RADIUS = 0.005;
/** A beat's ink, its push at its weakest and strongest, and its reach. */
const BEAT_INK = 0.9;
const BEAT_PUSH = 0.25;
const BEAT_PUSH_LOUD = 0.5;
const BEAT_RADIUS = 0.012;
/** A frame counts for this long at most: one after a pause puts in no more than this. */
const LONGEST_FRAME = 0.1;

/** A colour with less colour in it than this makes grey ink, which in water is white smoke. */
const INK_COLOUR = 0.3;
/** An ink has at least this much colour: a pale one is made as strong, in its own hue. */
const INK_STRENGTH = 0.65;

const colourIn = (color: Rgb) => {
  const top = Math.max(...color);
  return top > 0 ? (top - Math.min(...color)) / top : 0;
};

/**
 * The cover's colours as inks: those for a whole screen (auroraColors),
 * without the ones that are near grey, and the pale ones made stronger. A
 * cover of nothing else gets the night colours.
 */
export function fluidColors(colors: readonly Rgb[]): Rgb[] {
  const inks = auroraColors(colors)
    .filter((color) => colourIn(color) >= INK_COLOUR)
    .map((color): Rgb => {
      const has = colourIn(color);
      if (has >= INK_STRENGTH) return color;
      // Its parts are drawn away from its brightest one, which stays.
      const top = Math.max(...color);
      const more = INK_STRENGTH / has;
      return [
        top - (top - color[0]) * more,
        top - (top - color[1]) * more,
        top - (top - color[2]) * more,
      ];
    });
  return inks.length > 0 ? inks : auroraColors([]);
}

/** A cover's colour as ink of a strength. */
export function fluidInk(color: Rgb, strength: number): [number, number, number] {
  return [(color[0] / 255) * strength, (color[1] / 255) * strength, (color[2] / 255) * strength];
}

/**
 * Where a brush is `seconds` into its wandering: two slow sines of its own,
 * a turn taking about half a minute.
 */
export function fluidBrushAt(brush: number, seconds: number): { x: number; y: number } {
  const turn = seconds * (0.19 + brush * 0.045);
  return {
    x: 0.5 + 0.38 * Math.sin(turn * 1.3 + brush * 2.4) * Math.cos(turn * 0.6 + brush),
    y: 0.5 + 0.34 * Math.cos(turn + brush * 1.7),
  };
}

/**
 * The splats of each frame of music, in turn. `random` gives the place a
 * beat falls and the way it pushes.
 */
export function fluidSplatter(
  random: () => number = Math.random,
): (music: FluidMusic) => FluidSplat[] {
  let seconds = random() * 600;
  let beats = 0;
  return ({ dt, beat, bands, colors }) => {
    const frame = Math.min(LONGEST_FRAME, Math.max(0, dt));
    const splats: FluidSplat[] = [];
    for (let brush = 0; brush < FLUID_BRUSHES; brush++) {
      const loud = Math.min(1, bands[brush]!);
      if (loud < QUIET) continue;
      const at = fluidBrushAt(brush, seconds);
      const next = fluidBrushAt(brush, seconds + 0.05);
      const way = Math.hypot(next.x - at.x, next.y - at.y) || 1;
      const push = BRUSH_PUSH * loud * frame;
      splats.push({
        ...at,
        dx: ((next.x - at.x) / way) * push,
        dy: ((next.y - at.y) / way) * push,
        color: fluidInk(colors[brush % colors.length]!, BRUSH_INK * loud * frame),
        radius: BRUSH_RADIUS,
      });
    }
    if (beat) {
      const angle = random() * 2 * Math.PI;
      const push = BEAT_PUSH + (BEAT_PUSH_LOUD - BEAT_PUSH) * Math.min(1, bands[0]);
      splats.push({
        x: 0.2 + 0.6 * random(),
        y: 0.25 + 0.5 * random(),
        dx: Math.cos(angle) * push,
        dy: Math.sin(angle) * push,
        // Each beat the next of the cover's colours.
        color: fluidInk(colors[beats % colors.length]!, BEAT_INK),
        radius: BEAT_RADIUS,
      });
      beats += 1;
    }
    seconds += frame;
    return splats;
  };
}

/** The analyser's level below which a part of the sound counts as silent, by where the part starts. */
const BAND_FLOOR = 0.3;

/**
 * How loud the sound is between two frequencies, 0 to 1, from an analyser's
 * bytes: their mean, spread out again as the low end's is (bassLevel).
 */
export function bandLevel(
  levels: Uint8Array,
  sampleRate: number,
  fromHz: number,
  toHz: number,
): number {
  const binHz = sampleRate / (levels.length * 2);
  const from = Math.min(levels.length - 1, Math.max(1, Math.floor(fromHz / binHz)));
  const to = Math.min(levels.length, Math.max(from + 1, Math.ceil(toHz / binHz)));
  let sum = 0;
  for (let bin = from; bin < to; bin++) sum += levels[bin]!;
  const level = sum / (to - from) / 255;
  return Math.pow(Math.max(0, level - BAND_FLOOR) / (1 - BAND_FLOOR), 1.6);
}
