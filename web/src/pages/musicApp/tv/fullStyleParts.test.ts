import { describe, expect, it } from "vitest";

import type { Rgb } from "./coverColors";
import { fillPalette, followLevel, fullCanvasSize, turnColors } from "./fullStyleParts";

describe("fullCanvasSize", () => {
  it("is the view's own size up to 2160 lines, and keeps its shape beyond", () => {
    expect(fullCanvasSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fullCanvasSize(3840, 2160)).toEqual({ width: 3840, height: 2160 });
    expect(fullCanvasSize(7680, 4320)).toEqual({ width: 3840, height: 2160 });
  });

  it("is smaller for fewer lines, in the same shape, and never nothing", () => {
    expect(fullCanvasSize(3840, 2160, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fullCanvasSize(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
    expect(fullCanvasSize(2560, 1080, 540)).toEqual({ width: 1280, height: 540 });
    expect(fullCanvasSize(0, 0)).toEqual({ width: 1, height: 1 });
  });
});

describe("turnColors", () => {
  it("shows a colour at once that was not shown, and takes one on its way step by step", () => {
    const shown: Rgb[] = [];
    turnColors(shown, [[100, 0, 0]], 0.1);
    expect(shown).toEqual([[100, 0, 0]]);
    turnColors(shown, [[0, 0, 200]], 0.5);
    expect(shown).toEqual([[50, 0, 100]]);
    turnColors(shown, [[0, 0, 200]], 5);
    expect(shown).toEqual([[0, 0, 200]]);
  });

  it("has as many colours as are wanted", () => {
    const shown: Rgb[] = [
      [1, 1, 1],
      [2, 2, 2],
      [3, 3, 3],
    ];
    turnColors(shown, [[9, 9, 9]], 0);
    expect(shown).toEqual([[1, 1, 1]]);
  });
});

describe("fillPalette", () => {
  it("gives a shader four colours from 0 to 1, going through fewer again", () => {
    const three = new Float32Array(12);
    fillPalette(
      [
        [255, 0, 0],
        [0, 51, 0],
      ],
      three,
      3,
    );
    expect(Array.from(three)).toEqual([1, 0, 0, 0, 0.2, 0, 1, 0, 0, 0, 0.2, 0].map(Math.fround));
    const four = new Float32Array(16);
    fillPalette([[0, 0, 255]], four, 4);
    expect(Array.from(four)).toEqual([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });
});

describe("followLevel", () => {
  it("goes up fast and down slowly, and by the second, not by the frame", () => {
    const up = followLevel(0, 1, 0.1);
    const down = 1 - followLevel(1, 0, 0.1);
    expect(up).toBeGreaterThan(0.5);
    expect(down).toBeLessThan(0.25);
    // Two frames of a 120 Hz screen come to the one of 60.
    const two = followLevel(followLevel(0, 1, 1 / 120), 1, 1 / 120);
    expect(two).toBeCloseTo(followLevel(0, 1, 1 / 60), 10);
    expect(followLevel(0.4, 0.4, 1)).toBe(0.4);
    expect(followLevel(0.4, 1, 0)).toBe(0.4);
  });
});
