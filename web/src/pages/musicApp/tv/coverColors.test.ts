import { describe, expect, it } from "vitest";

import { pickCoverColors } from "./coverColors";

function pixels(...runs: [count: number, r: number, g: number, b: number, a?: number][]) {
  return runs.flatMap(([count, r, g, b, a = 255]) =>
    Array.from({ length: count }, () => [r, g, b, a]).flat(),
  );
}

describe("pickCoverColors", () => {
  it("picks the colours that fill a cover, the strong ones before the grey", () => {
    const colors = pickCoverColors(
      pixels([300, 120, 120, 120], [200, 220, 30, 30], [76, 20, 60, 230]),
    );
    expect(colors).toHaveLength(3);
    expect(colors[0]).toEqual([220, 30, 30]);
    expect(colors[1]).toEqual([20, 60, 230]);
    // The grey is lifted for a black screen and stays grey.
    expect(colors[2]).toEqual([215, 215, 215]);
  });

  it("lifts a dark colour and keeps its hue", () => {
    const [color] = pickCoverColors(pixels([576, 60, 20, 10]));
    expect(color).toEqual([215, 72, 36]);
  });

  it("takes two shades of one colour as one, and at most four colours", () => {
    expect(pickCoverColors(pixels([300, 200, 40, 40], [276, 215, 50, 45]))).toHaveLength(1);
    const many = pickCoverColors(
      pixels(
        [100, 255, 0, 0],
        [100, 0, 255, 0],
        [100, 0, 0, 255],
        [100, 255, 255, 0],
        [100, 255, 0, 255],
        [76, 0, 255, 255],
      ),
    );
    expect(many).toHaveLength(4);
  });

  it("leaves out stray pixels, what is nearly black, and what is transparent", () => {
    const colors = pickCoverColors(
      pixels([500, 10, 10, 10], [70, 40, 90, 200], [6, 250, 250, 0], [100, 255, 0, 0, 0]),
    );
    expect(colors).toEqual([[43, 97, 215]]);
    expect(pickCoverColors(pixels([10, 255, 0, 0, 0]))).toEqual([]);
    expect(pickCoverColors([])).toEqual([]);
  });
});
