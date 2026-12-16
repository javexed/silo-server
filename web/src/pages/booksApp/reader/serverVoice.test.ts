import { describe, expect, it } from "vitest";

import { placeWords } from "./serverVoice";
import { keptAs, pickServerVoice, serverVoicesFor, type KeptVoice } from "./useReadAloud";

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

describe("pickServerVoice", () => {
  const book = { contentId: "b", fileId: 1, title: "", authors: [], cover: null, lang: "en" };
  const offered = {
    available: true,
    voices: ["chatterbox", "af_heart"],
    default_voice: "chatterbox",
  };
  const kept: KeptVoice = { voice: "af_heart", find: () => Promise.resolve(undefined) };

  it("online: the chosen Silo voice, the default for none, the device's for a device voice", () => {
    expect(pickServerVoice(offered, kept, false, book, "silo:af_heart")).toBe("af_heart");
    expect(pickServerVoice(offered, kept, false, book, null)).toBe("chatterbox");
    expect(pickServerVoice(offered, kept, false, book, "com.apple.voice.Samantha")).toBeNull();
  });

  it("offline: the voice the book was downloaded with, unless a device voice is chosen", () => {
    expect(pickServerVoice(null, kept, false, book, "silo:chatterbox")).toBe("af_heart");
    expect(pickServerVoice(null, kept, false, book, null)).toBe("af_heart");
    expect(pickServerVoice(null, kept, false, book, "com.apple.voice.Samantha")).toBeNull();
    expect(pickServerVoice(null, null, false, book, "silo:chatterbox")).toBeNull();
  });

  it("none once the voice has failed", () => {
    expect(pickServerVoice(offered, kept, true, book, null)).toBeNull();
    expect(pickServerVoice(null, kept, true, book, null)).toBeNull();
  });
});

describe("keptAs", () => {
  const kept: KeptVoice = { voice: "af_heart", find: () => Promise.resolve(undefined) };
  const live = ["af_heart", "bf_emma"];

  it("lets a voice for downloads stand for the voice the book was downloaded in", () => {
    expect(keptAs({ voice: "aiden" }, kept, live)).toEqual({ voice: "af_heart" });
  });

  it("leaves a sentence a live voice said as it is", () => {
    expect(keptAs({ voice: "bf_emma" }, kept, live)).toEqual({ voice: "bf_emma" });
    expect(keptAs(undefined, kept, live)).toBeUndefined();
  });
});
