import { describe, expect, it } from "vitest";

import {
  MOST_PARTICLES,
  PARTICLE_LEVELS,
  PARTICLE_SHAPES,
  particleCount,
  particleMusic,
  particleShapes,
} from "./particleField";

describe("particleCount", () => {
  it("is a million for a quick card and half a million for another, or one not measured", () => {
    expect(particleCount(0, 2.1)).toBe(1_000_000);
    expect(particleCount(0, 4)).toBe(1_000_000);
    expect(particleCount(0, 4.1)).toBe(500_000);
    expect(particleCount(0, 7.9)).toBe(500_000);
    expect(particleCount(0, null)).toBe(500_000);
    expect(MOST_PARTICLES).toBe(1_000_000);
  });

  it("halves with each step the watch takes, down to a quarter", () => {
    expect([0, 1, 2].map((level) => particleCount(level, 3))).toEqual([
      1_000_000, 500_000, 250_000,
    ]);
    expect([0, 1, 2].map((level) => particleCount(level, null))).toEqual([
      500_000, 250_000, 125_000,
    ]);
    expect(PARTICLE_LEVELS).toBe(3);
  });

  it("has no level past the last or before the first", () => {
    expect(particleCount(7, 3)).toBe(250_000);
    expect(particleCount(-1, 3)).toBe(1_000_000);
    expect(particleCount(1.9, 3)).toBe(500_000);
  });
});

describe("particleShapes", () => {
  it("holds a shape for most of its time and then goes over into the next", () => {
    expect(particleShapes(0)).toEqual({ from: 0, to: 1, blend: 0 });
    expect(particleShapes(0.5)).toEqual({ from: 0, to: 1, blend: 0 });
    const half = particleShapes(0.84);
    expect(half.blend).toBeCloseTo(0.5, 5);
    expect(particleShapes(0.999).blend).toBeGreaterThan(0.99);
    expect(particleShapes(1)).toEqual({ from: 1, to: 2, blend: 0 });
  });

  it("comes round to the first shape after the last", () => {
    expect(particleShapes(PARTICLE_SHAPES - 1)).toMatchObject({ from: PARTICLE_SHAPES - 1, to: 0 });
    expect(particleShapes(PARTICLE_SHAPES + 2.2)).toMatchObject({ from: 2, to: 3 });
  });

  it("never jumps: the end of one going-over is the start of the next shape", () => {
    for (let phase = 0; phase < PARTICLE_SHAPES; phase += 0.01) {
      const { from, to, blend } = particleShapes(phase);
      expect(blend).toBeGreaterThanOrEqual(0);
      expect(blend).toBeLessThanOrEqual(1);
      expect(to).toBe((from + 1) % PARTICLE_SHAPES);
    }
  });
});

describe("particleMusic", () => {
  const silent = { dt: 1 / 60, beat: false, bands: [0, 0, 0] as const };
  const loud = { dt: 1 / 60, beat: false, bands: [1, 1, 1] as const };
  const run = (
    step: ReturnType<typeof particleMusic>,
    music: Parameters<typeof step>[0],
    frames: number,
  ) => {
    let frame = step(music);
    for (let index = 1; index < frames; index++) frame = step(music);
    return frame;
  };

  it("drifts on without sound: the flow and the view go on slowly, nothing pulses", () => {
    const step = particleMusic(() => 0);
    const first = step(silent);
    const later = run(step, silent, 60);
    expect(later.seconds - first.seconds).toBeCloseTo(0.35, 2);
    expect(later.turn - first.turn).toBeCloseTo(0.05, 3);
    expect(later).toMatchObject({ bass: 0, middle: 0, top: 0, pulse: 0, glow: 0 });
  });

  it("runs faster and turns faster the louder the music, and follows it up within a moment", () => {
    const quiet = particleMusic(() => 0);
    const noisy = particleMusic(() => 0);
    const calm = run(quiet, silent, 120);
    const stirred = run(noisy, loud, 120);
    expect(stirred.seconds).toBeGreaterThan(calm.seconds * 2.5);
    expect(stirred.turn).toBeGreaterThan(calm.turn * 2);
    expect(stirred.bass).toBeGreaterThan(0.95);
    expect(stirred.middle).toBeGreaterThan(0.95);
    expect(stirred.top).toBeGreaterThan(0.95);
  });

  it("lets a level down more slowly than it took it up", () => {
    const step = particleMusic(() => 0);
    const up = run(step, loud, 12).bass;
    const down = run(step, silent, 12).bass;
    expect(up).toBeGreaterThan(0.8);
    expect(down).toBeGreaterThan(0.5 * up);
    expect(run(step, silent, 240).bass).toBeLessThan(0.01);
  });

  it("pulses on a beat, harder with a loud low end, and the pulse dies away within a second", () => {
    const step = particleMusic(() => 0);
    expect(step({ dt: 1 / 60, beat: true, bands: [0, 0, 0] }).pulse).toBeCloseTo(0.5, 5);
    expect(step({ dt: 1 / 60, beat: true, bands: [1, 0, 0] }).pulse).toBeCloseTo(1, 5);
    const after = run(step, silent, 60);
    expect(after.pulse).toBeLessThan(0.05);
    expect(after.pulse).toBeGreaterThan(0);
    // The glow rises with the push and is gone long before it.
    const lit = particleMusic(() => 0);
    expect(lit({ dt: 1 / 60, beat: true, bands: [1, 0, 0] }).glow).toBeCloseTo(1, 5);
    const soon = run(lit, silent, 20);
    expect(soon.glow).toBeLessThan(0.06);
    expect(soon.pulse).toBeGreaterThan(0.3);
    // A weak beat does not cut a strong one short.
    step({ dt: 1 / 60, beat: true, bands: [1, 0, 0] });
    expect(step({ dt: 1 / 60, beat: true, bands: [0, 0, 0] }).pulse).toBeGreaterThan(0.9);
  });

  it("tells how long ago the last beat fell and how strong it was, for the wave that runs out from it", () => {
    const step = particleMusic(() => 0);
    // No beat yet: long ago, and of no strength.
    expect(step(silent)).toMatchObject({ beatAge: 10, beatStrength: 0 });
    expect(step({ dt: 1 / 60, beat: true, bands: [0.4, 0, 0] })).toMatchObject({
      beatAge: 0,
      beatStrength: 0.7,
    });
    const later = run(step, silent, 30);
    expect(later.beatAge).toBeCloseTo(0.5, 5);
    expect(later.beatStrength).toBe(0.7);
    // The next beat starts the wave anew, at its own strength.
    expect(step({ dt: 1 / 60, beat: true, bands: [1, 0, 0] })).toMatchObject({
      beatAge: 0,
      beatStrength: 1,
    });
    // Without another, the age stops counting where no wave is left.
    expect(run(step, { ...silent, dt: 1 / 20 }, 400).beatAge).toBe(10);
  });

  it("goes by the second and not by the frame, and takes a late frame for a twentieth at most", () => {
    const sixty = particleMusic(() => 0);
    const hundredTwenty = particleMusic(() => 0);
    const one = run(sixty, loud, 60);
    const other = run(hundredTwenty, { ...loud, dt: 1 / 120 }, 120);
    expect(other.seconds).toBeCloseTo(one.seconds, 2);
    expect(other.turn).toBeCloseTo(one.turn, 3);
    expect(other.bass).toBeCloseTo(one.bass, 5);
    const late = particleMusic(() => 0);
    const first = late(silent);
    const next = late({ ...silent, dt: 3 });
    expect(next.dt).toBe(1 / 20);
    expect(next.seconds - first.seconds).toBeCloseTo(0.35 / 20, 5);
    expect(late({ ...silent, dt: -1 }).dt).toBe(0);
  });

  it("goes round the shapes, sooner in loud music, and starts where it is told", () => {
    const step = particleMusic(() => 0.5);
    const start = step(silent);
    expect(start.from).toBe(Math.floor(0.5 * PARTICLE_SHAPES));
    // Loud: a shape every 22 / 1.5 seconds.
    const later = run(step, { ...loud, dt: 1 / 20 }, 20 * 16);
    expect(later.from).toBe((start.from + 1) % PARTICLE_SHAPES);
    const slow = particleMusic(() => 0.5);
    slow(silent);
    expect(run(slow, { ...silent, dt: 1 / 20 }, 20 * 16).from).toBe(start.from);
  });
});
