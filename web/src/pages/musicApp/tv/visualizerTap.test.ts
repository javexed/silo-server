import { describe, expect, it } from "vitest";

import { beatDetector, lowPower } from "./visualizerTap";

describe("beatDetector", () => {
  it("hears a kick that stands out of the low end, not the low end itself", () => {
    const heard = beatDetector();
    const beats: number[] = [];
    // A bass line at one level, with a kick four times as strong every half second.
    for (let now = 0; now < 4000; now += 33) {
      const kick = now % 500 < 33 && now >= 1000;
      if (heard(kick ? 4e-3 : 1e-3, now)) beats.push(now);
    }
    expect(beats.length).toBe(6);
    for (const at of beats) expect(at % 500).toBeLessThan(33);
  });

  it("is quiet in a quiet low end and keeps beats apart", () => {
    const heard = beatDetector();
    let beats = 0;
    for (let now = 0; now < 2000; now += 33) if (heard(now % 66 === 0 ? 4e-8 : 1e-9, now)) beats++;
    expect(beats).toBe(0);
    const close = beatDetector();
    for (let now = 0; now < 1000; now += 33) close(1e-3, now);
    expect(close(5e-3, 1000)).toBe(true);
    expect(close(1e-1, 1100)).toBe(false);
  });
});

describe("lowPower", () => {
  it("adds up the bins of the low end", () => {
    const decibels = new Float32Array(512).fill(-Infinity);
    decibels[1] = -30;
    decibels[3] = -30;
    decibels[100] = 0;
    expect(lowPower(decibels, 48000)).toBeCloseTo(2e-3, 6);
  });
});
