import { followLevel, LONGEST_FRAME, type FrameMusic } from "../kit/fullStyleParts";

// What the music does to Flythrough: a slow flight down a tunnel that winds
// without end. The spectrum goes to the shader as a row of bins, which shape
// the tunnel's wall; the sound's loudness sets the pace a little, and a beat
// sends a ring of light down the tunnel ahead. It leans calm: the flight
// never hurries.

/** Steps of quality: the lines the picture is worked out at, which the browser stretches to the screen. */
const FLYTHROUGH_LINES = [1080, 720, 540] as const;
export const FLYTHROUGH_LEVELS = FLYTHROUGH_LINES.length;

/** The lines drawn at a level of quality (0 is the best) for a view of `lines` of the screen's own. */
export function flythroughLines(level: number, lines: number): number {
  const step = Math.min(FLYTHROUGH_LEVELS - 1, Math.max(0, Math.floor(level)));
  return Math.max(1, Math.min(Math.round(lines), FLYTHROUGH_LINES[step]!));
}

/** The spectrum for the shader: this many bins, each a byte. */
export const SPECTRUM_BINS = 64;
/** From the lowest note worth drawing to where music thins out, each bin the same step in pitch. */
const SPECTRUM_HZ = [40, 12000] as const;
/** The analyser's level below which a bin counts as silent. */
const SPECTRUM_FLOOR = 0.3;

/**
 * The analyser's bytes as {@link SPECTRUM_BINS} bins even in pitch, low to
 * high: each the loudest of its part of the spectrum, spread out again as
 * the bands' levels are (bandLevel), 0 to 255.
 */
export function spectrumBins(levels: Uint8Array, sampleRate: number, into: Uint8Array): Uint8Array {
  const binHz = sampleRate / (levels.length * 2);
  const [low, high] = SPECTRUM_HZ;
  const octaves = Math.log2(high / low);
  for (let bin = 0; bin < into.length; bin++) {
    const fromHz = low * 2 ** ((octaves * bin) / into.length);
    const toHz = low * 2 ** ((octaves * (bin + 1)) / into.length);
    const from = Math.min(levels.length - 1, Math.max(1, Math.floor(fromHz / binHz)));
    const to = Math.min(levels.length, Math.max(from + 1, Math.ceil(toHz / binHz)));
    let most = 0;
    for (let at = from; at < to; at++) if (levels[at]! > most) most = levels[at]!;
    const level = Math.max(0, most / 255 - SPECTRUM_FLOOR) / (1 - SPECTRUM_FLOOR);
    into[bin] = Math.round(255 * Math.pow(level, 1.5));
  }
  return into;
}

/**
 * The tunnel comes round to itself after this far: every wave in it
 * (flythroughGl.ts) goes a whole number of times into 2000π, so the way
 * flown is kept below it and stays exact however long the music plays.
 */
export const FLIGHT_LOOP = 2000 * Math.PI;

/** What a frame of the flight is drawn from. */
export interface FlightFrame {
  /** How far down the tunnel the eye is, from 0 to {@link FLIGHT_LOOP}. */
  way: number;
  /** How far the eye has rolled about the way it flies, in radians. */
  roll: number;
  /** A beat, 1 at the most as it falls, dying away within a second or so. */
  pulse: number;
  /** The low end, the middle and the top: up fast, down slowly. */
  bass: number;
  middle: number;
  top: number;
}

/** The flight's pace without sound and what loud music adds, in tunnel radii a second, about. */
const PACE = 0.55;
const PACE_LOUD = 0.75;
/** The roll, a second, and what the middle of the sound adds to it. */
const ROLL = 0.025;
const ROLL_LOUD = 0.06;
const PULSE_FALL = 2.2;

/** The frames of the flight for each frame of music, in turn; `random` says where in the tunnel it starts. */
export function flythroughFlight(
  random: () => number = Math.random,
): (music: FrameMusic) => FlightFrame {
  let way = random() * FLIGHT_LOOP;
  let roll = 0;
  let pulse = 0;
  let bass = 0;
  let middle = 0;
  let top = 0;
  return ({ dt, beat, bands }) => {
    const frame = Math.min(LONGEST_FRAME, Math.max(0, dt));
    bass = followLevel(bass, Math.min(1, bands[0]), frame);
    middle = followLevel(middle, Math.min(1, bands[1]), frame);
    top = followLevel(top, Math.min(1, bands[2]), frame);
    const loud = 0.5 * bass + 0.3 * middle + 0.2 * top;
    way = (way + frame * 2 * (PACE + PACE_LOUD * loud)) % FLIGHT_LOOP;
    roll = (roll + frame * (ROLL + ROLL_LOUD * middle)) % (2 * Math.PI);
    pulse *= Math.exp(-PULSE_FALL * frame);
    if (beat) pulse = Math.max(pulse, 0.5 + 0.5 * Math.min(1, bands[0]));
    return { way, roll, pulse, bass, middle, top };
  };
}
