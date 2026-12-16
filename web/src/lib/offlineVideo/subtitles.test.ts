import { describe, expect, it } from "vitest";
import { offlineSubtitleCues } from "./subtitles";

describe("offlineSubtitleCues", () => {
  it("reads SRT timing and strips markup the browser would print", () => {
    const srt =
      "﻿1\r\n00:00:01,500 --> 00:00:03,250\r\n<i>Hello</i>\r\n{\\an8}there\r\n\r\n" +
      "2\r\n00:01:02,000 --> 00:01:04,000\r\nAgain\r\n";
    expect(offlineSubtitleCues(srt)).toEqual([
      { start: 1.5, end: 3.25, text: "Hello\nthere" },
      { start: 62, end: 64, text: "Again" },
    ]);
  });

  it("drops cues left empty or with no duration", () => {
    const vtt =
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<b></b>\n\n00:00:05.000 --> 00:00:05.000\nZero\n";
    expect(offlineSubtitleCues(vtt)).toEqual([]);
  });
});
