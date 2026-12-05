import { describe, expect, it } from "vitest";

import { AURORA_BLOBS, auroraBlobs, type AuroraBlob } from "./auroraPainters";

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
