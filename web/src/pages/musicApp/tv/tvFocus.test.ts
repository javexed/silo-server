import { describe, expect, it } from "vitest";

import { nextTvFocus, type TvBox } from "./tvFocus";

const box = (left: number, top: number, width = 100, height = 100): TvBox => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

// Two rows of three tiles, and a wide button under them.
const grid = [
  box(0, 0),
  box(120, 0),
  box(240, 0),
  box(0, 120),
  box(120, 120),
  box(240, 120),
  box(0, 260, 340, 60),
];

describe("nextTvFocus", () => {
  it("moves along a row and stops at its end", () => {
    expect(nextTvFocus(grid[0]!, grid, "right")).toBe(1);
    expect(nextTvFocus(grid[1]!, grid, "left")).toBe(0);
    expect(nextTvFocus(grid[2]!, grid, "right")).toBe(-1);
    expect(nextTvFocus(grid[0]!, grid, "left")).toBe(-1);
  });

  it("goes to the tile straight under or over, not a nearer one aside", () => {
    expect(nextTvFocus(grid[2]!, grid, "down")).toBe(5);
    expect(nextTvFocus(grid[4]!, grid, "up")).toBe(1);
  });

  it("reaches a wide control from any tile over it, and goes back up to the one over its start", () => {
    expect(nextTvFocus(grid[5]!, grid, "down")).toBe(6);
    expect(nextTvFocus(grid[6]!, grid, "up")).toBe(3);
  });

  it("goes down or up to the nearest control aside when none is straight ahead", () => {
    const stairs = [box(0, 0), box(300, 200), box(150, 400)];
    expect(nextTvFocus(stairs[0]!, stairs, "down")).toBe(2);
    expect(nextTvFocus(stairs[2]!, stairs, "up")).toBe(1);
  });

  it("does not leave its row sideways", () => {
    const stairs = [box(0, 0), box(300, 200)];
    expect(nextTvFocus(stairs[0]!, stairs, "right")).toBe(-1);
    expect(nextTvFocus(stairs[1]!, stairs, "left")).toBe(-1);
  });

  it("never answers the control it starts from", () => {
    expect(nextTvFocus(grid[0]!, [grid[0]!], "down")).toBe(-1);
  });
});
