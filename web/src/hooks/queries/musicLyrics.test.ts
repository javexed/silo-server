import { describe, expect, it } from "vitest";

import { currentLyricLine, type MusicLyrics } from "./musicLyrics";

const synced: MusicLyrics = {
  synced: true,
  lines: [
    { startMs: 2000, text: "One" },
    { startMs: 6000, text: "" },
    { startMs: 10000, text: "Two" },
  ],
};

describe("currentLyricLine", () => {
  it("is the last line whose time has come", () => {
    expect(currentLyricLine(synced, 0)).toBe(-1);
    expect(currentLyricLine(synced, 1.7)).toBe(-1);
    expect(currentLyricLine(synced, 1.9)).toBe(0);
    expect(currentLyricLine(synced, 5)).toBe(0);
    expect(currentLyricLine(synced, 6)).toBe(1);
    expect(currentLyricLine(synced, 400)).toBe(2);
  });

  it("is no line for lyrics without times", () => {
    expect(currentLyricLine({ synced: false, lines: [{ text: "One" }] }, 30)).toBe(-1);
    expect(currentLyricLine({ synced: true, lines: [] }, 30)).toBe(-1);
  });
});
