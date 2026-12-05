import { describe, expect, it } from "vitest";

import type { Rgb } from "./coverColors";
import { fluidCanvasSize, FLUID_LEVELS, fluidQuality } from "./fluidSim";
import {
  bandLevel,
  FLUID_BRUSHES,
  fluidBrushAt,
  fluidColors,
  fluidInk,
  fluidSplatter,
  type FluidSplat,
} from "./fluidSplats";

const COVER: Rgb[] = fluidColors([
  [230, 60, 40],
  [40, 90, 220],
  [240, 200, 60],
]);
/** A source of numbers that is the same every time. */
function numbers(): () => number {
  let seed = 7;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}
const ink = (splats: readonly FluidSplat[]) =>
  splats.reduce((sum, splat) => sum + splat.color[0] + splat.color[1] + splat.color[2], 0);
const push = (splat: FluidSplat) => Math.hypot(splat.dx, splat.dy);

describe("fluidSplatter", () => {
  it("puts nothing in without sound", () => {
    const splats = fluidSplatter(numbers());
    for (let frame = 0; frame < 120; frame++) {
      expect(splats({ dt: 1 / 60, beat: false, bands: [0, 0, 0], colors: COVER })).toEqual([]);
    }
    // Nor for a murmur.
    expect(splats({ dt: 1 / 60, beat: false, bands: [0.03, 0.02, 0.01], colors: COVER })).toEqual(
      [],
    );
  });

  it("has a brush for each part of the sound that is loud, in the cover's colours in turn", () => {
    const splats = fluidSplatter(numbers());
    const all = splats({ dt: 1 / 60, beat: false, bands: [0.8, 0.5, 0.3], colors: COVER });
    expect(all.length).toBe(FLUID_BRUSHES);
    all.forEach((splat, brush) => {
      const [r, g, b] = COVER[brush]!;
      // The ink is the colour, thinned: the same share of each of the three.
      expect(splat.color[0] / splat.color[1]).toBeCloseTo(r / g, 5);
      expect(splat.color[2] / splat.color[1]).toBeCloseTo(b / g, 5);
    });
    const low = splats({ dt: 1 / 60, beat: false, bands: [0.8, 0, 0], colors: COVER });
    expect(low.length).toBe(1);
  });

  it("lets in more ink, and pulls harder, the louder the part is", () => {
    const quiet = fluidSplatter(numbers())({
      dt: 1 / 60,
      beat: false,
      bands: [0.2, 0, 0],
      colors: COVER,
    });
    const loud = fluidSplatter(numbers())({
      dt: 1 / 60,
      beat: false,
      bands: [0.8, 0, 0],
      colors: COVER,
    });
    expect(ink(loud)).toBeCloseTo(ink(quiet) * 4, 6);
    expect(push(loud[0]!)).toBeCloseTo(push(quiet[0]!) * 4, 6);
  });

  it("puts in the same ink a second whatever the screen's frame rate", () => {
    const total = (hz: number) => {
      const splats = fluidSplatter(numbers());
      let sum = 0;
      let pushed = 0;
      for (let frame = 0; frame < hz; frame++) {
        const made = splats({ dt: 1 / hz, beat: false, bands: [0.6, 0.6, 0.6], colors: COVER });
        sum += ink(made);
        pushed += made.reduce((all, splat) => all + push(splat), 0);
      }
      return { sum, pushed };
    };
    const sixty = total(60);
    const fast = total(144);
    expect(fast.sum).toBeCloseTo(sixty.sum, 6);
    expect(fast.pushed).toBeCloseTo(sixty.pushed, 6);
  });

  it("lets in no more ink in a second of the loudest sound than twice what shows as full light", () => {
    const splats = fluidSplatter(numbers());
    let most = 0;
    for (let frame = 0; frame < 60; frame++) {
      const made = splats({ dt: 1 / 60, beat: false, bands: [1, 1, 1], colors: COVER });
      most += Math.max(...made[0]!.color);
    }
    expect(most).toBeGreaterThan(0.6);
    expect(most).toBeLessThan(2.1);
  });

  it("drops ink on a beat: one splat more, wider than a brush's, on the screen, pushed some way", () => {
    const splats = fluidSplatter(numbers());
    const bands = [0.7, 0.4, 0.2] as const;
    const without = splats({ dt: 1 / 60, beat: false, bands, colors: COVER });
    const withBeat = splats({ dt: 1 / 60, beat: true, bands, colors: COVER });
    expect(withBeat.length).toBe(without.length + 1);
    const drop = withBeat.at(-1)!;
    expect(drop.radius).toBeGreaterThan(without[0]!.radius);
    expect(drop.x).toBeGreaterThanOrEqual(0.2);
    expect(drop.x).toBeLessThanOrEqual(0.8);
    expect(drop.y).toBeGreaterThanOrEqual(0.25);
    expect(drop.y).toBeLessThanOrEqual(0.75);
    expect(push(drop)).toBeGreaterThan(push(without[0]!));
    // Slow ink: a beat moves the water by less than the picture's height a second.
    expect(push(drop)).toBeLessThan(1);
    // A beat is heard without the brushes as well.
    const alone = splats({ dt: 1 / 60, beat: true, bands: [0, 0, 0], colors: COVER });
    expect(alone.length).toBe(1);
  });

  it("gives each beat the next of the cover's colours, and a louder low end a harder push", () => {
    const splats = fluidSplatter(numbers());
    const drops = [0, 1, 2, 3].map(
      () => splats({ dt: 1 / 60, beat: true, bands: [0, 0, 0], colors: COVER })[0]!,
    );
    drops.forEach((drop, beat) => {
      const [r, g] = COVER[beat % COVER.length]!;
      expect(drop.color[0] / drop.color[1]).toBeCloseTo(r / g, 5);
    });
    const soft = fluidSplatter(numbers())({
      dt: 1 / 60,
      beat: true,
      bands: [0, 0, 0],
      colors: COVER,
    });
    const hard = fluidSplatter(numbers())({
      dt: 1 / 60,
      beat: true,
      bands: [1, 0, 0],
      colors: COVER,
    });
    expect(push(hard.at(-1)!)).toBeGreaterThan(push(soft.at(-1)!) * 1.5);
  });

  it("does not make up for a frame that came after a pause", () => {
    const usual = fluidSplatter(numbers())({
      dt: 0.1,
      beat: false,
      bands: [1, 0, 0],
      colors: COVER,
    });
    const late = fluidSplatter(numbers())({ dt: 30, beat: false, bands: [1, 0, 0], colors: COVER });
    expect(ink(late)).toBeCloseTo(ink(usual), 9);
  });

  it("keeps the brushes on the screen, moving slowly", () => {
    for (let brush = 0; brush < FLUID_BRUSHES; brush++) {
      for (let seconds = 0; seconds < 900; seconds += 0.5) {
        const at = fluidBrushAt(brush, seconds);
        expect(at.x).toBeGreaterThan(0.05);
        expect(at.x).toBeLessThan(0.95);
        expect(at.y).toBeGreaterThan(0.1);
        expect(at.y).toBeLessThan(0.9);
        const next = fluidBrushAt(brush, seconds + 1);
        // Never a quarter of the screen in a second.
        expect(Math.hypot(next.x - at.x, next.y - at.y)).toBeLessThan(0.25);
      }
    }
  });
});

describe("fluidColors", () => {
  const colour = (ink: Rgb) => (Math.max(...ink) - Math.min(...ink)) / Math.max(...ink);

  it("gives a white cover, a grey one and none the night colours, not white ink", () => {
    for (const cover of [[[255, 255, 255]], [[128, 128, 128]], []] as Rgb[][]) {
      const inks = fluidColors(cover);
      expect(inks.length).toBe(3);
      for (const ink of inks) {
        expect(colour(ink)).toBeGreaterThan(0.5);
        // Dark: no more than two thirds of full, as on a screen full of Aurora.
        expect(Math.max(...fluidInk(ink, 1))).toBeLessThanOrEqual(0.67);
      }
    }
  });

  it("leaves out a cover's greys and keeps its colours", () => {
    const inks = fluidColors([
      [210, 40, 50],
      [200, 200, 205],
      [60, 60, 66],
      [30, 80, 200],
    ]);
    expect(inks.length).toBe(2);
    for (const ink of inks) expect(colour(ink)).toBeGreaterThan(0.5);
    // A pale colour, as of a sepia cover, is made a strong ink of its own hue.
    const [sepia] = fluidColors([[190, 170, 130]]);
    expect(colour(sepia!)).toBeGreaterThan(0.6);
    expect(sepia![0]).toBeGreaterThan(sepia![1]);
    expect(sepia![1]).toBeGreaterThan(sepia![2]);
    expect(inks[0]![0]).toBeGreaterThan(inks[0]![2]);
    expect(inks[1]![2]).toBeGreaterThan(inks[1]![0]);
  });
});

describe("bandLevel", () => {
  const levels = (fill: (hz: number) => number) => {
    const bins = new Uint8Array(512);
    for (let bin = 0; bin < bins.length; bin++) bins[bin] = fill((bin * 48000) / 1024);
    return bins;
  };

  it("is nothing for silence and for a part of the sound that is quiet", () => {
    expect(
      bandLevel(
        levels(() => 0),
        48000,
        250,
        2000,
      ),
    ).toBe(0);
    expect(
      bandLevel(
        levels(() => 60),
        48000,
        250,
        2000,
      ),
    ).toBe(0);
  });

  it("hears its own part of the sound only", () => {
    const middle = levels((hz) => (hz >= 250 && hz < 2000 ? 220 : 0));
    expect(bandLevel(middle, 48000, 250, 2000)).toBeGreaterThan(0.6);
    expect(bandLevel(middle, 48000, 2000, 8000)).toBe(0);
    expect(
      bandLevel(
        levels(() => 255),
        48000,
        2000,
        8000,
      ),
    ).toBe(1);
  });
});

describe("fluidQuality", () => {
  it("is coarser level by level, and never finer than the dye's most lines", () => {
    const sizes = Array.from({ length: FLUID_LEVELS }, (_, level) => fluidQuality(level, 2160));
    expect(sizes[0]).toEqual({ sim: 256, dye: 1440, pressureIterations: 20 });
    for (let level = 1; level < FLUID_LEVELS; level++) {
      expect(sizes[level]!.sim).toBeLessThan(sizes[level - 1]!.sim);
      expect(sizes[level]!.dye).toBeLessThan(sizes[level - 1]!.dye);
      expect(sizes[level]!.pressureIterations).toBeLessThan(sizes[level - 1]!.pressureIterations);
    }
    expect(fluidQuality(0, 1080).dye).toBe(1080);
    expect(fluidQuality(0, 600).dye).toBe(720);
  });

  it("draws at the screen's own size, up to 2160 lines", () => {
    expect(fluidCanvasSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fluidCanvasSize(3840, 2160)).toEqual({ width: 3840, height: 2160 });
    expect(fluidCanvasSize(5120, 2880)).toEqual({ width: 3840, height: 2160 });
  });
});
