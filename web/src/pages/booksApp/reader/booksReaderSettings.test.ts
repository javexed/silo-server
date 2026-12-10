import { afterEach, describe, expect, it } from "vitest";

import { READER_FONT_STACKS } from "@/reader/FoliateBookReader";
import {
  BOOKS_READER_DEFAULTS,
  BOOKS_READER_SPACING,
  fontOf,
  loadBooksReaderSettings,
  nearestChoice,
  saveBooksReaderSettings,
  stepTextSize,
} from "./booksReaderSettings";

describe("Silo Books' reader settings", () => {
  afterEach(() => localStorage.clear());

  it("starts with one column and keeps what was chosen, in this browser", () => {
    expect(loadBooksReaderSettings()).toEqual(BOOKS_READER_DEFAULTS);
    expect(BOOKS_READER_DEFAULTS.spread).toBe("none");
    saveBooksReaderSettings({ ...BOOKS_READER_DEFAULTS, theme: "sepia", fontSize: 140 });
    expect(loadBooksReaderSettings()).toMatchObject({ theme: "sepia", fontSize: 140 });
  });

  it("ignores settings it cannot read", () => {
    localStorage.setItem("silo-books-app-reader-settings", "{not json");
    expect(loadBooksReaderSettings()).toEqual(BOOKS_READER_DEFAULTS);
  });

  it("steps the text size and stops at either end", () => {
    expect(stepTextSize(112, 1)).toBe(125);
    expect(stepTextSize(112, -1)).toBe(100);
    expect(stepTextSize(115, -1)).toBe(112);
    expect(stepTextSize(200, 1)).toBe(200);
    expect(stepTextSize(80, -1)).toBe(80);
  });

  it("names the choice nearest to a value, and the font of a stack", () => {
    expect(nearestChoice(BOOKS_READER_SPACING, 1.6)).toBe("normal");
    expect(nearestChoice(BOOKS_READER_SPACING, 2.4)).toBe("relaxed");
    expect(fontOf(READER_FONT_STACKS.serif)).toBe("serif");
    expect(fontOf(READER_FONT_STACKS.mono)).toBe("original");
  });
});
