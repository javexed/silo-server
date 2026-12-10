import { describe, expect, it } from "vitest";

import { firstOnPage, nextSpeed, ssmlToSpoken, voicesFor } from "./readAloud";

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
});
