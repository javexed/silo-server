import { describe, expect, it } from "vitest";

import { placeWords } from "./serverVoice";
import { serverVoicesFor } from "./useReadAloud";

describe("placeWords", () => {
  it("finds each said word in the text, skipping punctuation", () => {
    const text = "It is a truth, universally acknowledged.";
    const words = [
      { text: "It", start: 0 },
      { text: "is", start: 0.1 },
      { text: "a", start: 0.2 },
      { text: "truth", start: 0.3 },
      { text: ",", start: 0.5 },
      { text: "universally", start: 0.6 },
      { text: "acknowledged", start: 1 },
      { text: ".", start: 1.5 },
    ];
    expect(placeWords(text, words)).toEqual([
      { at: 0, start: 0 },
      { at: 3, start: 0.1 },
      { at: 6, start: 0.2 },
      { at: 8, start: 0.3 },
      { at: 15, start: 0.6 },
      { at: 27, start: 1 },
    ]);
  });

  it("passes over a word said differently from how it is written", () => {
    const placed = placeWords("In 1811 she came.", [
      { text: "In", start: 0 },
      { text: "eighteen", start: 0.2 },
      { text: "eleven", start: 0.5 },
      { text: "she", start: 0.9 },
    ]);
    expect(placed.map((word) => word.at)).toEqual([0, 8]);
  });
});

describe("serverVoicesFor", () => {
  it("names Kokoro voices readably and keeps the book's language", () => {
    const voices = serverVoicesFor(["af_heart", "bf_emma", "ff_siwis", "custom-voice"], "en-GB");
    expect(voices).toEqual([
      { id: "silo:af_heart", name: "Heart", lang: "en-US" },
      { id: "silo:bf_emma", name: "Emma", lang: "en-GB" },
      { id: "silo:custom-voice", name: "custom-voice", lang: "" },
    ]);
  });

  it("names Chatterbox and offers it for English books only", () => {
    expect(serverVoicesFor(["chatterbox"], "en-US")).toEqual([
      { id: "silo:chatterbox", name: "Chatterbox", lang: "en" },
    ]);
    expect(serverVoicesFor(["chatterbox", "ff_siwis"], "fr")).toEqual([
      { id: "silo:ff_siwis", name: "Siwis", lang: "fr" },
    ]);
  });

  it("offers every voice when the book's language is unknown", () => {
    expect(serverVoicesFor(["af_heart", "ff_siwis"], "")).toHaveLength(2);
  });
});
