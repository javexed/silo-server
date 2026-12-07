import { followLevel, LONGEST_FRAME, type FrameMusic } from "../kit/fullStyleParts";

// What the music does to Particles HD, and how many dots a card is given.
// The dots are pulled towards a shape, one of a few that go over into each
// other, and carried about it by a flow; the low end swells the shape, the
// middle and the top of the sound stir the flow. A beat is an event: a wave
// of light that runs out through the dots from the middle, lifting them as it
// passes, and a glow of all of them, both over within a third of a second;
// and a small puff outwards, from where the dots are drawn back. Between
// beats it leans calm: the shape stays to be seen.

/** Steps of quality: each has half the dots of the one before. */
export const PARTICLE_LEVELS = 3;
/** The most dots there are, for a card that drew the fluid in {@link QUICK_CARD_MS}. */
export const MOST_PARTICLES = 1_000_000;
/** A card whose frame of fluid was measured at this or less starts with all the dots; another with half. */
const QUICK_CARD_MS = 4;

/**
 * How many dots are drawn at a level of quality (0 is the best) by a card
 * whose frame of fluid took `frameMs`, null where it was not measured: a
 * million, or half a million, halved with each level. The fewest are 125,000.
 */
export function particleCount(level: number, frameMs: number | null): number {
  const most = frameMs !== null && frameMs <= QUICK_CARD_MS ? MOST_PARTICLES : MOST_PARTICLES / 2;
  const step = Math.min(PARTICLE_LEVELS - 1, Math.max(0, Math.floor(level)));
  return most / 2 ** step;
}

/** The shapes the dots gather in (particleGpu.ts draws them in this order). */
export const PARTICLE_SHAPES = 5;
/** A shape stands this share of its time, and goes over into the next in the rest. */
const SHAPE_HOLD = 0.68;
/** A shape's time, in seconds of loud music; quiet music takes longer over it. */
const SHAPE_SECONDS = 22;

/** The shape at `phase` shapes into the round: which it is, which comes, and how far over it is, 0 to 1. */
export function particleShapes(phase: number): { from: number; to: number; blend: number } {
  const whole = Math.floor(phase);
  const part = Math.min(1, Math.max(0, (phase - whole - SHAPE_HOLD) / (1 - SHAPE_HOLD)));
  const from = ((whole % PARTICLE_SHAPES) + PARTICLE_SHAPES) % PARTICLE_SHAPES;
  return { from, to: (from + 1) % PARTICLE_SHAPES, blend: part * part * (3 - 2 * part) };
}

/** What a frame of the dots is worked out from. */
export interface ParticleFrame {
  /** The flow's own clock, in seconds: it runs faster the louder the music. */
  seconds: number;
  /** The step, in seconds. */
  dt: number;
  from: number;
  to: number;
  blend: number;
  /** The low end, the middle and the top as the dots feel them: up fast, down slowly. */
  bass: number;
  middle: number;
  top: number;
  /** A beat, 1 at the most as it falls, dying away within a second: the push it gives the dots. */
  pulse: number;
  /** The same beat as a glow of the dots, gone in a quarter of a second or less. */
  glow: number;
  /** How long ago the last beat fell, in seconds, and how strong it was, 0.5 to 1: its wave is that far out. */
  beatAge: number;
  beatStrength: number;
  /** How far the view has turned about the dots, in radians. */
  turn: number;
}

/** How fast a beat's push dies away, a second, and its glow. */
const PULSE_FALL = 3.2;
const GLOW_FALL = 12;
/** A beat this long ago, in seconds, has no wave left to tell of. */
const BEAT_OVER = 10;
/** The view turns this fast without sound, and this much faster with the middle at its loudest, a second. */
const TURN = 0.05;
const TURN_LOUD = 0.11;
/** The flow's clock without sound, and what loud music adds to it. */
const FLOW = 0.35;
const FLOW_LOUD = 0.9;

/**
 * The frames of the dots for each frame of music, in turn. `random` says
 * where in the round of shapes, and of the flow, a picture starts.
 */
export function particleMusic(
  random: () => number = Math.random,
): (music: FrameMusic) => ParticleFrame {
  let seconds = random() * 600;
  let phase = Math.floor(random() * PARTICLE_SHAPES);
  let turn = random() * 2 * Math.PI;
  let bass = 0;
  let middle = 0;
  let top = 0;
  let pulse = 0;
  let glow = 0;
  let beatAge = BEAT_OVER;
  let beatStrength = 0;
  return ({ dt, beat, bands }) => {
    const frame = Math.min(LONGEST_FRAME, Math.max(0, dt));
    bass = followLevel(bass, Math.min(1, bands[0]), frame);
    middle = followLevel(middle, Math.min(1, bands[1]), frame);
    top = followLevel(top, Math.min(1, bands[2]), frame);
    const loud = 0.5 * bass + 0.3 * middle + 0.2 * top;
    seconds += frame * (FLOW + FLOW_LOUD * loud);
    phase += (frame / SHAPE_SECONDS) * (0.5 + loud);
    turn += frame * (TURN + TURN_LOUD * middle);
    pulse *= Math.exp(-PULSE_FALL * frame);
    glow *= Math.exp(-GLOW_FALL * frame);
    // A beat in quiet music is half a beat in loud.
    beatAge = Math.min(BEAT_OVER, beatAge + frame);
    if (beat) {
      const strength = 0.5 + 0.5 * Math.min(1, bands[0]);
      pulse = Math.max(pulse, strength);
      glow = Math.max(glow, strength);
      beatAge = 0;
      beatStrength = strength;
    }
    return {
      seconds,
      dt: frame,
      ...particleShapes(phase),
      bass,
      middle,
      top,
      pulse,
      glow,
      beatAge,
      beatStrength,
      turn,
    };
  };
}
