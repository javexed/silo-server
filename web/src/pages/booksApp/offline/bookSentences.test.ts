import { describe, expect, it } from "vitest";

import { voiceEstimate } from "./bookSentences";

describe("voiceEstimate", () => {
  it("is about 0.3 MB a minute at 900 characters a minute", () => {
    const sentences = Array.from({ length: 600 }, () => "x".repeat(90)); // 54,000 characters
    const { minutes, bytes } = voiceEstimate(sentences);
    expect(minutes).toBe(60);
    expect(Math.round(bytes / (1024 * 1024))).toBe(18);
  });

  it("is never under a minute", () => {
    expect(voiceEstimate(["Hi."]).minutes).toBe(1);
  });
});
