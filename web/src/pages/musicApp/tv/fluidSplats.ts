import { auroraColors } from "./auroraPainters";
import type { Rgb } from "./coverColors";

// What the music does to the fluid. Three brushes wander slowly over the
// picture, one for the low end, one for the middle and one for the top of the
// sound; each lets a little ink into the water as loud as its part of the
// sound is, and much more when that part rises above what it was a moment
// ago, and pulls the water gently along its way. A beat is an event: a wide
// bloom of ink at a place of its own, opened by a ring of pushes that the
// water damps within a second, and a short glow of the ink that is there
// (fluidGlow). Between beats the water drifts slowly, so that what the music
// does stands out against it. Without sound nothing is put in, and the water
// comes to rest. Ink, not a strobe.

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
/**
 * The ink a brush lets in a second for a part of the sound that holds at its
 * loudest, and what one that is rising adds; the push it gives the water, a
 * second; and how far it reaches, and how much further when the part rises.
 */
const BRUSH_INK = 0.8;
const BRUSH_INK_RISING = 3.0;
const BRUSH_PUSH = 0.7;
const BRUSH_RADIUS = 0.005;
const BRUSH_RADIUS_RISING = 1.2;
/** A part of the sound is rising by as much as it is above its mean of about this long, in seconds. */
const USUAL_SECONDS = 0.7;
/** A part this far above its mean is rising all the way. */
const RISE_FULL = 0.3;
/** A beat's bloom: its ink, its reach, and the push it is given, at its weakest and strongest. */
const BEAT_INK = 1.0;
const BEAT_RADIUS = 0.02;
const BEAT_PUSH = 0.6;
const BEAT_PUSH_LOUD = 1.5;
/** Around the bloom, this many smaller drops of the next colour, each pushed away from it. */
const BEAT_PETALS = 2;
const PETAL_INK = 0.5;
const PETAL_RADIUS = 0.01;
const PETAL_AWAY = 0.07;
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
 * a turn taking about forty seconds.
 */
export function fluidBrushAt(brush: number, seconds: number): { x: number; y: number } {
  const turn = seconds * (0.14 + brush * 0.034);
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
  // What each part of the sound has been of late: a part above it is rising.
  const usual: number[] = [];
  return ({ dt, beat, bands, colors }) => {
    const frame = Math.min(LONGEST_FRAME, Math.max(0, dt));
    const splats: FluidSplat[] = [];
    for (let brush = 0; brush < FLUID_BRUSHES; brush++) {
      const loud = Math.min(1, bands[brush]!);
      const before = usual[brush] ?? loud;
      usual[brush] = before + (loud - before) * (1 - Math.exp(-frame / USUAL_SECONDS));
      if (loud < QUIET) continue;
      const rising = Math.min(1, Math.max(0, loud - before) / RISE_FULL);
      const at = fluidBrushAt(brush, seconds);
      const next = fluidBrushAt(brush, seconds + 0.05);
      const way = Math.hypot(next.x - at.x, next.y - at.y) || 1;
      // The push goes by how loud the part is alone: a rise thickens the ink and does not hurry the water.
      const push = BRUSH_PUSH * loud * frame;
      splats.push({
        ...at,
        dx: ((next.x - at.x) / way) * push,
        dy: ((next.y - at.y) / way) * push,
        color: fluidInk(
          colors[brush % colors.length]!,
          (BRUSH_INK * loud + BRUSH_INK_RISING * rising) * frame,
        ),
        radius: BRUSH_RADIUS * (1 + BRUSH_RADIUS_RISING * rising),
      });
    }
    if (beat) {
      const angle = random() * 2 * Math.PI;
      const push = BEAT_PUSH + (BEAT_PUSH_LOUD - BEAT_PUSH) * Math.min(1, bands[0]);
      const x = 0.2 + 0.6 * random();
      const y = 0.25 + 0.5 * random();
      splats.push({
        x,
        y,
        dx: Math.cos(angle) * push,
        dy: Math.sin(angle) * push,
        // Each beat the next of the cover's colours.
        color: fluidInk(colors[beats % colors.length]!, BEAT_INK),
        radius: BEAT_RADIUS,
      });
      // The petals open the bloom: to the sides of the way it is pushed, and away from it.
      for (let petal = 0; petal < BEAT_PETALS; petal++) {
        const side = angle + (2 * Math.PI * (petal + 1)) / (BEAT_PETALS + 1);
        splats.push({
          x: x + Math.cos(side) * PETAL_AWAY,
          y: y + Math.sin(side) * PETAL_AWAY,
          dx: Math.cos(side) * push,
          dy: Math.sin(side) * push,
          color: fluidInk(colors[(beats + 1) % colors.length]!, PETAL_INK),
          radius: PETAL_RADIUS,
        });
      }
      beats += 1;
    }
    seconds += frame;
    return splats;
  };
}

/** How fast a beat's glow dies away, a second: it is gone in about a third of one. */
const GLOW_FALL = 9;

/**
 * The glow of the ink on a beat, frame by frame: from 0, at rest, to 1 at
 * the most as a beat with a loud low end falls. The picture's light grows by
 * a share of it (fluidSim.ts), where there is ink: a glow, not a flash.
 */
export function fluidGlow(): (dt: number, beat: boolean, bass: number) => number {
  let glow = 0;
  return (dt, beat, bass) => {
    glow *= Math.exp(-GLOW_FALL * Math.min(LONGEST_FRAME, Math.max(0, dt)));
    if (beat) glow = Math.max(glow, 0.6 + 0.4 * Math.min(1, Math.max(0, bass)));
    return glow;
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
