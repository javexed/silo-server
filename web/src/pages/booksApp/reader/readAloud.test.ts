import { describe, expect, it } from "vitest";

import {
  firstOnPage,
  partAt,
  nextSpeed,
  ssmlToSpoken,
  bestVoice,
  voiceName,
  voiceQuality,
  voicesFor,
  wordIndexAt,
  wordRanges,
} from "./readAloud";

const SSML = (body: string) =>
  `<speak xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-GB">${body}</speak>`;

describe("read aloud", () => {
  it("splits a block into its marked sentences", () => {
    const spoken = ssmlToSpoken(
      SSML(
        '<mark name="0"/>It is a truth <emphasis>universally</emphasis> acknowledged. <mark name="1"/>However<break/>little   known.',
      ),
    );
    expect(spoken.lang).toBe("en-GB");
    expect(spoken.parts).toEqual([
      { mark: "0", text: "It is a truth universally acknowledged." },
      { mark: "1", text: "However little known." },
    ]);
  });

  it("keeps unmarked text and drops parts with nothing to say", () => {
    const spoken = ssmlToSpoken(SSML('Chapter 1 <mark name="0"/> … <mark name="1"/>Go.'));
    expect(spoken.parts).toEqual([
      { mark: null, text: "Chapter 1" },
      { mark: "1", text: "Go." },
    ]);
  });

  it("says nothing for no block or broken markup", () => {
    expect(ssmlToSpoken(undefined).parts).toEqual([]);
    expect(ssmlToSpoken("<speak><mark").parts).toEqual([]);
  });

  it("steps the speed round", () => {
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(2)).toBe(0.75);
    expect(nextSpeed(1.1)).toBe(1.25);
  });

  it("offers the voices of the book's language, the exact dialect first", () => {
    const voices = [
      { name: "Thomas", lang: "fr-FR", voiceURI: "t" },
      { name: "Samantha", lang: "en-US", voiceURI: "s" },
      { name: "Daniel", lang: "en-GB", voiceURI: "d" },
      { name: "Karen", lang: "en_AU", voiceURI: "k" },
    ];
    expect(voicesFor(voices, "en-GB").map((v) => v.name)).toEqual(["Daniel", "Karen", "Samantha"]);
    expect(voicesFor(voices, "de").map((v) => v.name)).toHaveLength(4);
    expect(voicesFor(voices, "")).toHaveLength(4);
  });

  it("puts the most natural voices first and leaves out the ones made for effect", () => {
    const voices = [
      { name: "Albert", lang: "en-US", voiceURI: "com.apple.speech.synthesis.voice.Albert" },
      { name: "Fred", lang: "en-US", voiceURI: "com.apple.speech.synthesis.voice.Fred" },
      { name: "Eddy", lang: "en-US", voiceURI: "com.apple.eloquence.en-US.Eddy" },
      { name: "Samantha", lang: "en-US", voiceURI: "com.apple.voice.compact.en-US.Samantha" },
      { name: "Daniel", lang: "en-GB", voiceURI: "com.apple.voice.compact.en-GB.Daniel" },
      { name: "Evan (Enhanced)", lang: "en-US", voiceURI: "com.apple.voice.enhanced.en-US.Evan" },
      { name: "Ava", lang: "en-US", voiceURI: "com.apple.voice.premium.en-US.Ava" },
    ];
    expect(voicesFor(voices, "en-GB").map(voiceName)).toEqual([
      "Ava",
      "Evan",
      "Daniel",
      "Samantha",
      "Eddy",
      "Fred",
    ]);
    expect(voiceQuality(voices[6]!)).toBe("premium");
    expect(voiceQuality(voices[5]!)).toBe("enhanced");
    expect(voiceQuality(voices[2]!)).toBe("basic");
    expect(bestVoice(voices, "en-US")?.name).toBe("Ava");
    // With only compact voices, the device's own default is kept.
    expect(bestVoice(voices.slice(0, 5), "en-US")).toBeUndefined();
  });

  it("starts at the first sentence that begins on the page shown", () => {
    const parts = [
      { mark: "0", text: "“Did not you?" },
      { mark: "1", text: "I did for you. But that is one great difference." },
      { mark: "2", text: "You have liked many a stupider person." },
      { mark: "3", text: "“Dear Lizzy!”" },
    ];
    expect(
      firstOnPage(parts, "difference. You have liked many a stupider person.” “Dear Lizzy!”"),
    ).toBe(2);
    expect(firstOnPage(parts, "a stupider person. Next page.")).toBe(-1);
    expect(firstOnPage(parts, "")).toBe(0);
  });

  it("takes over at the very sentence, even one a shorter one fits inside", () => {
    const parts = [
      { mark: "0", text: "Yes." },
      { mark: "1", text: "Oh yes." },
      { mark: "2", text: "Oh yes. Yes." },
    ];
    expect(partAt(parts, "Oh yes. Yes.")).toBe(2);
    expect(partAt(parts, "Oh yes.")).toBe(1);
    expect(partAt(parts, "Nothing like it.")).toBe(-1);
  });

  it("finds the word the voice is at", () => {
    const said = "Mrs. John Dashwood — didn't say a-piece.";
    expect(wordIndexAt(said, 0)).toBe(0);
    expect(wordIndexAt(said, 5)).toBe(1);
    expect(wordIndexAt(said, 19)).toBe(3); // the dash is no word: on to "didn't"
    expect(wordIndexAt(said, said.indexOf("a-piece") + 3)).toBe(5);
    expect(wordIndexAt(said, said.length)).toBe(-1);
  });

  it("finds the same words on the page, across elements", () => {
    document.body.innerHTML =
      "<p id='p'>Before. Mrs. John <i>Dash</i>wood — didn't say <b>a-piece</b>. After.</p>";
    const p = document.getElementById("p")!;
    const range = document.createRange();
    const first = p.firstChild as Text;
    range.setStart(first, first.data.indexOf("Mrs."));
    const last = p.lastChild as Text;
    range.setEnd(last, last.data.indexOf("After") - 1);
    const words = wordRanges(range).map((r) => r.toString());
    expect(words).toEqual(["Mrs", "John", "Dashwood", "didn't", "say", "a-piece"]);
    expect(words[wordIndexAt("Mrs. John Dashwood — didn't say a-piece.", 19)]).toBe("didn't");
  });
});
