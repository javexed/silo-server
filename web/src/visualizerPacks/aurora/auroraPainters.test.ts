import { describe, expect, it } from "vitest";

import { AURORA_BLOBS, auroraBlobs, auroraColors, type AuroraBlob } from "./auroraPainters";
import { NEUTRAL_COVER_COLORS } from "../kit/colors";

describe("auroraBlobs", () => {
  it("keeps every blob's middle on the screen, whenever it is asked", () => {
    const blobs: AuroraBlob[] = [];
    for (let seconds = 0; seconds < 3600; seconds += 7.3) {
      auroraBlobs(seconds, 0, blobs);
      expect(blobs).toHaveLength(AURORA_BLOBS);
      for (const { x, y, radius } of blobs) {
        expect(x).toBeGreaterThanOrEqual(0.1);
        expect(x).toBeLessThanOrEqual(0.9);
        expect(y).toBeGreaterThanOrEqual(0.14);
        expect(y).toBeLessThanOrEqual(0.86);
        expect(radius).toBeGreaterThan(0.25);
      }
    }
  });

  it("moves slowly: no blob goes further than a twentieth of the screen in a second", () => {
    for (let seconds = 0; seconds < 600; seconds += 1) {
      const from = auroraBlobs(seconds, 0, []);
      const to = auroraBlobs(seconds + 1, 0, []);
      for (let blob = 0; blob < AURORA_BLOBS; blob++) {
        expect(Math.hypot(to[blob]!.x - from[blob]!.x, to[blob]!.y - from[blob]!.y)).toBeLessThan(
          0.05,
        );
      }
    }
  });

  it("swells with the music", () => {
    const quiet = auroraBlobs(12, 0, []);
    const loud = auroraBlobs(12, 1, []);
    for (let blob = 0; blob < AURORA_BLOBS; blob++) {
      expect(loud[blob]!.radius).toBeCloseTo(quiet[blob]!.radius * 1.2);
    }
  });
});

describe("auroraColors", () => {
  it("brings the colours drawn with on black down to a screenful's brightness", () => {
    for (const color of auroraColors([
      [215, 60, 40],
      [70, 120, 215],
      [215, 200, 160],
    ])) {
      expect(Math.max(...color)).toBeLessThanOrEqual(170);
      expect(Math.max(...color)).toBeGreaterThanOrEqual(85);
    }
  });

  it("gives a cover of greys, or none, deep colours rather than white", () => {
    for (const colors of [[], NEUTRAL_COVER_COLORS, [[215, 215, 215] as const]]) {
      const deep = auroraColors(colors);
      expect(deep.length).toBeGreaterThan(1);
      for (const color of deep) expect(Math.max(...color)).toBeLessThanOrEqual(160);
    }
  });
});
