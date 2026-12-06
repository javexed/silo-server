import { describe, expect, it } from "vitest";

import {
  FLIGHT_LOOP,
  FLYTHROUGH_LEVELS,
  flythroughFlight,
  flythroughLines,
  SPECTRUM_BINS,
  spectrumBins,
} from "./flythroughFlight";

describe("flythroughLines", () => {
  it("is worked out at 1080 lines at most, and at the screen's own where it has fewer", () => {
    expect(flythroughLines(0, 2160)).toBe(1080);
    expect(flythroughLines(0, 1440)).toBe(1080);
    expect(flythroughLines(0, 1080)).toBe(1080);
    expect(flythroughLines(0, 900)).toBe(900);
  });

  it("steps down to 720 and 540 lines, and no further", () => {
    expect([0, 1, 2].map((level) => flythroughLines(level, 2160))).toEqual([1080, 720, 540]);
    expect(flythroughLines(1, 600)).toBe(600);
    expect(flythroughLines(9, 2160)).toBe(540);
    expect(flythroughLines(-2, 2160)).toBe(1080);
    expect(FLYTHROUGH_LEVELS).toBe(3);
  });
});

describe("spectrumBins", () => {
  const RATE = 48000;
  /** An analyser's bytes with one level between two frequencies. */
  const heard = (fromHz: number, toHz: number, level: number) => {
    const levels = new Uint8Array(512);
    const binHz = RATE / 1024;
    for (let bin = 0; bin < levels.length; bin++) {
      if (bin * binHz >= fromHz && bin * binHz < toHz) levels[bin] = level;
    }
    return levels;
  };
  const bins = (levels: Uint8Array) => spectrumBins(levels, RATE, new Uint8Array(SPECTRUM_BINS));

  it("is silent for silence and for what lies under the floor", () => {
    expect(Array.from(bins(new Uint8Array(512))).every((bin) => bin === 0)).toBe(true);
    expect(Array.from(bins(heard(0, 24000, 70))).every((bin) => bin === 0)).toBe(true);
  });

  it("is full for a full spectrum, and in between for one in between", () => {
    expect(Array.from(bins(heard(0, 24000, 255))).every((bin) => bin === 255)).toBe(true);
    const half = bins(heard(0, 24000, 166));
    expect(half[10]).toBeGreaterThan(40);
    expect(half[10]).toBeLessThan(128);
  });

  it("puts the low notes in the first bins and the high in the last", () => {
    const low = bins(heard(40, 200, 255));
    const high = bins(heard(4000, 12000, 255));
    expect(low[2]).toBe(255);
    expect(low[SPECTRUM_BINS - 1]).toBe(0);
    expect(high[SPECTRUM_BINS - 1]).toBe(255);
    expect(high[2]).toBe(0);
    // Even in pitch: the octave from 1 to 2 kHz takes as many bins as the one from 2 to 4.
    const count = (levels: Uint8Array) => Array.from(bins(levels)).filter((bin) => bin > 0).length;
    expect(Math.abs(count(heard(1000, 2000, 255)) - count(heard(2000, 4000, 255)))).toBeLessThan(3);
  });

  it("never reads the lowest bin, which is no note, and takes every bin from somewhere", () => {
    const levels = new Uint8Array(512);
    levels[0] = 255;
    expect(Array.from(bins(levels)).every((bin) => bin === 0)).toBe(true);
    // A narrow analyser: several bins of the picture share one of its bins, none is left out.
    const few = new Uint8Array(16).fill(255);
    expect(Array.from(spectrumBins(few, RATE, new Uint8Array(SPECTRUM_BINS)))).not.toContain(0);
  });
});

describe("flythroughFlight", () => {
  const silent = { dt: 1 / 60, beat: false, bands: [0, 0, 0] as const };
  const loud = { dt: 1 / 60, beat: false, bands: [1, 1, 1] as const };
  const run = (
    step: ReturnType<typeof flythroughFlight>,
    music: Parameters<typeof step>[0],
    frames: number,
  ) => {
    let frame = step(music);
    for (let index = 1; index < frames; index++) frame = step(music);
    return frame;
  };

  it("glides on slowly without sound, and never fast: loud music little more than doubles the pace", () => {
    const quiet = flythroughFlight(() => 0);
    const noisy = flythroughFlight(() => 0);
    const calm = run(quiet, silent, 60);
    const fast = run(noisy, loud, 60);
    expect(calm.way).toBeCloseTo(1.1, 1);
    expect(fast.way).toBeGreaterThan(calm.way * 1.8);
    expect(fast.way).toBeLessThan(calm.way * 2.5);
    expect(fast.roll).toBeGreaterThan(calm.roll);
    expect(calm).toMatchObject({ pulse: 0, bass: 0, middle: 0, top: 0 });
  });

  it("stays inside the tunnel's round however long it flies", () => {
    const step = flythroughFlight(() => 0.9999);
    const first = step(silent);
    expect(first.way).toBeLessThan(FLIGHT_LOOP);
    expect(first.way).toBeGreaterThan(FLIGHT_LOOP * 0.99);
    const later = run(step, { ...loud, dt: 1 / 20 }, 400);
    expect(later.way).toBeGreaterThanOrEqual(0);
    expect(later.way).toBeLessThan(100);
    expect(later.roll).toBeLessThan(2 * Math.PI);
  });

  it("pulses on a beat, harder with a loud low end, and the pulse dies away", () => {
    const step = flythroughFlight(() => 0);
    expect(step({ dt: 1 / 60, beat: true, bands: [0, 0, 0] }).pulse).toBeCloseTo(0.5, 5);
    expect(step({ dt: 1 / 60, beat: true, bands: [1, 0, 0] }).pulse).toBeCloseTo(1, 5);
    expect(run(step, silent, 30).pulse).toBeGreaterThan(0.2);
    expect(run(step, silent, 120).pulse).toBeLessThan(0.01);
  });

  it("goes by the second and not by the frame, and takes a late frame for a twentieth at most", () => {
    const sixty = flythroughFlight(() => 0);
    const thirty = flythroughFlight(() => 0);
    const one = run(sixty, loud, 60);
    const other = run(thirty, { ...loud, dt: 1 / 30 }, 30);
    expect(other.way).toBeCloseTo(one.way, 1);
    expect(other.bass).toBeCloseTo(one.bass, 5);
    const late = flythroughFlight(() => 0);
    expect(late({ ...silent, dt: 10 }).way).toBeCloseTo(1.1 / 20, 5);
  });
});
