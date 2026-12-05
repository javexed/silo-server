import { describe, expect, it } from "vitest";

import type { MusicLyrics } from "@/hooks/queries/musicLyrics";
import { lyricLineWords, lyricMoment } from "./lyricMoments";

const lyrics: MusicLyrics = {
  synced: true,
  lines: [
    { startMs: 2000, text: "One and extraordinary" },
    { startMs: 6000, text: "Second line" },
    { startMs: 8000, text: "" },
    { startMs: 20_000, text: "After the pause" },
    { startMs: 60_000, text: "The last one" },
  ],
};

describe("lyricLineWords", () => {
  it("spreads a line's words over its time, a longer word taking longer", () => {
    const { words, endMs } = lyricLineWords(lyrics, 0);
    expect(words.map((word) => word.text)).toEqual(["One", "and", "extraordinary"]);
    // Weights 4, 4 and 14 of 22, over the four seconds until the next line.
    expect(words.map((word) => word.startMs)).toEqual([2000, 2727, 3455]);
    expect(endMs).toBe(6000);
  });

  it("takes a line before a long silence to be over when its letters are, not when the next comes", () => {
    const { words, endMs } = lyricLineWords(lyrics, 3);
    expect(endMs).toBe(20_000 + 16 * 260);
    expect(words.at(-1)!.startMs).toBeLessThan(endMs);
    // The last line has no next one to end it.
    expect(lyricLineWords(lyrics, 4).endMs).toBe(60_000 + 13 * 260);
  });

  it("has no words for a pause", () => {
    expect(lyricLineWords(lyrics, 2)).toEqual({ words: [], endMs: 8000 });
  });
});

describe("lyricMoment", () => {
  it("is nothing for lyrics without times", () => {
    expect(lyricMoment({ synced: false, lines: [{ text: "Plain" }] }, 3)).toBeNull();
  });

  it("is before the first line until its time, and names it as the next", () => {
    expect(lyricMoment(lyrics, 0.5)).toEqual({ mode: "before", index: -1, next: 0, sung: 0 });
  });

  it("counts the words sung so far, a little ahead of the music", () => {
    expect(lyricMoment(lyrics, 1.85)).toEqual({ mode: "line", index: 0, next: 1, sung: 1 });
    expect(lyricMoment(lyrics, 2.6)).toMatchObject({ index: 0, sung: 2 });
    expect(lyricMoment(lyrics, 3.3)).toMatchObject({ index: 0, sung: 3 });
    expect(lyricMoment(lyrics, 6.5)).toMatchObject({ mode: "line", index: 1, next: 3 });
  });

  it("is a gap in a pause the lyrics have, and once a line is long over", () => {
    expect(lyricMoment(lyrics, 9)).toEqual({ mode: "gap", index: 2, next: 3, sung: 0 });
    // The line at 20 s is over at about 24 s, lingers, and gives way.
    expect(lyricMoment(lyrics, 26)).toMatchObject({ mode: "line", index: 3, sung: 3 });
    expect(lyricMoment(lyrics, 30)).toEqual({ mode: "gap", index: 3, next: 4, sung: 0 });
    // Over, but the next line is near: it stays, so nothing flickers in between.
    const close: MusicLyrics = {
      synced: true,
      lines: [
        { startMs: 2000, text: "Hi" },
        { startMs: 8000, text: "There" },
      ],
    };
    expect(lyricMoment(close, 6.6)).toMatchObject({ mode: "line", index: 0, sung: 1 });
  });

  it("is after the last line when that is over", () => {
    expect(lyricMoment(lyrics, 61)).toMatchObject({ mode: "line", index: 4, next: -1 });
    expect(lyricMoment(lyrics, 75)).toEqual({ mode: "after", index: 4, next: -1, sung: 0 });
  });
});
