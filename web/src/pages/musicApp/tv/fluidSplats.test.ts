import { describe, expect, it } from "vitest";

import type { Rgb } from "./coverColors";
import { fluidCanvasSize, FLUID_LEVELS, fluidQuality } from "./fluidSim";
import {
  bandLevel,
  FLUID_BRUSHES,
  fluidBrushAt,
  fluidColors,
  fluidGlow,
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
    expect(most).toBeGreaterThan(0.4);
    expect(most).toBeLessThan(2.1);
  });

  it("lets in much more ink, further out, while a part of the sound rises, and pulls no harder for it", () => {
    const splats = fluidSplatter(numbers());
    const held = { dt: 1 / 60, beat: false, colors: COVER, bands: [0.3, 0, 0] as const };
    for (let frame = 0; frame < 120; frame++) splats(held);
    const steady = splats(held)[0]!;
    const risen = splats({ ...held, bands: [0.7, 0, 0] })[0]!;
    // Steady at 0.7 it would be 7/3 the ink; rising to it, several times that.
    expect(ink([risen])).toBeGreaterThan(ink([steady]) * 6);
    expect(risen.radius).toBeGreaterThan(steady.radius * 1.5);
    expect(push(risen)).toBeCloseTo((push(steady) * 0.7) / 0.3, 6);
    // Held there, it is the steady ink of that loudness again within a few seconds.
    const loud = { ...held, bands: [0.7, 0, 0] as const };
    for (let frame = 0; frame < 300; frame++) splats(loud);
    const settled = splats(loud)[0]!;
    expect(ink([settled])).toBeCloseTo((ink([steady]) * 0.7) / 0.3, 2);
    expect(settled.radius).toBeCloseTo(steady.radius, 4);
    // A part that falls is not rising.
    const fallen = splats(held)[0]!;
    expect(ink([fallen])).toBeCloseTo(ink([steady]), 6);
  });

  it("makes a beat an event: a wide bloom on the screen and two smaller drops beside it, pushed apart", () => {
    const splats = fluidSplatter(numbers());
    const bands = [0.7, 0.4, 0.2] as const;
    const without = splats({ dt: 1 / 60, beat: false, bands, colors: COVER });
    const withBeat = splats({ dt: 1 / 60, beat: true, bands, colors: COVER });
    expect(withBeat.length).toBe(without.length + 3);
    const [bloom, ...petals] = withBeat.slice(without.length) as [FluidSplat, ...FluidSplat[]];
    expect(bloom.radius).toBeGreaterThan(without[0]!.radius * 3);
    expect(bloom.x).toBeGreaterThanOrEqual(0.2);
    expect(bloom.x).toBeLessThanOrEqual(0.8);
    expect(bloom.y).toBeGreaterThanOrEqual(0.25);
    expect(bloom.y).toBeLessThanOrEqual(0.75);
    // As much ink at once as a brush at its loudest lets in in more than a second.
    expect(ink([bloom])).toBeGreaterThan(ink(without.slice(0, 1)) * 60);
    // A push many times a brush's, for the moment the water lets it last, and never two heights a second.
    expect(push(bloom)).toBeGreaterThan(push(without[0]!) * 100);
    expect(push(bloom)).toBeLessThan(2);
    for (const petal of petals) {
      expect(petal.radius).toBeLessThan(bloom.radius);
      expect(ink([petal])).toBeLessThan(ink([bloom]));
      expect(Math.hypot(petal.x - bloom.x, petal.y - bloom.y)).toBeCloseTo(0.07, 6);
      // Away from the bloom.
      expect(petal.dx * (petal.x - bloom.x) + petal.dy * (petal.y - bloom.y)).toBeGreaterThan(0);
      expect(petal.x).toBeGreaterThan(0.1);
      expect(petal.x).toBeLessThan(0.9);
    }
    // The three pushes go three ways: together they move the water nowhere.
    const sum = [bloom, ...petals].reduce(
      (all, splat) => [all[0]! + splat.dx, all[1]! + splat.dy],
      [0, 0],
    );
    expect(Math.hypot(sum[0]!, sum[1]!)).toBeLessThan(1e-9);
    // A beat is heard without the brushes as well.
    const alone = splats({ dt: 1 / 60, beat: true, bands: [0, 0, 0], colors: COVER });
    expect(alone.length).toBe(3);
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
        // Never an eighth of the screen in a second.
        expect(Math.hypot(next.x - at.x, next.y - at.y)).toBeLessThan(0.125);
      }
    }
  });
});

describe("fluidGlow", () => {
  it("is nothing without a beat, rises on one, more with a loud low end, and is gone in a third of a second", () => {
    const glow = fluidGlow();
    expect(glow(1 / 60, false, 1)).toBe(0);
    expect(glow(1 / 60, true, 0)).toBeCloseTo(0.6, 6);
    expect(glow(1 / 60, true, 1)).toBeCloseTo(1, 6);
    let now = 1;
    for (let frame = 0; frame < 6; frame++) now = glow(1 / 60, false, 1);
    // A tenth of a second on, well under half of it is left.
    expect(now).toBeLessThan(0.45);
    expect(now).toBeGreaterThan(0.3);
    for (let frame = 0; frame < 14; frame++) now = glow(1 / 60, false, 1);
    expect(now).toBeLessThan(0.06);
  });

  it("dies away by the second and not by the frame, and a weak beat does not dim a strong one", () => {
    const sixty = fluidGlow();
    const thirty = fluidGlow();
    sixty(1 / 60, true, 1);
    thirty(1 / 30, true, 1);
    let a = 0;
    let b = 0;
    for (let frame = 0; frame < 12; frame++) a = sixty(1 / 60, false, 0);
    for (let frame = 0; frame < 6; frame++) b = thirty(1 / 30, false, 0);
    expect(a).toBeCloseTo(b, 6);
    const glow = fluidGlow();
    glow(1 / 60, true, 1);
    expect(glow(1 / 60, true, 0)).toBeGreaterThan(0.8);
    // A frame after a pause is not a leap, and the glow is never more than 1.
    expect(glow(60, true, 5)).toBe(1);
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
