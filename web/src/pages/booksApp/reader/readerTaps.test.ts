import { describe, expect, it } from "vitest";

import { minutesLeft, movedTooFar, tapAction, tapZone } from "./readerTaps";

describe("the reader's taps", () => {
  it("turns the page on the outer thirds and shows the controls in the middle", () => {
    expect(tapZone(10, 390)).toBe("left");
    expect(tapZone(195, 390)).toBe("middle");
    expect(tapZone(380, 390)).toBe("right");
    expect(tapZone(5, 0)).toBe("middle");
  });

  it("turns forward on the right in a left-to-right book and on the left in a right-to-left one", () => {
    expect(tapAction("right", false)).toBe("next");
    expect(tapAction("left", false)).toBe("prev");
    expect(tapAction("left", true)).toBe("next");
    expect(tapAction("right", true)).toBe("prev");
    expect(tapAction("middle", true)).toBe("controls");
  });

  it("takes a press that moved as a swipe, not a tap", () => {
    expect(movedTooFar({ x: 0, y: 0 }, { x: 4, y: 3 })).toBe(false);
    expect(movedTooFar({ x: 0, y: 0 }, { x: 30, y: 0 })).toBe(true);
    expect(movedTooFar(null, { x: 30, y: 0 })).toBe(false);
  });

  it("rounds the minutes left to whole ones, at least one", () => {
    expect(minutesLeft(0.2)).toBe(1);
    expect(minutesLeft(12.6)).toBe(13);
    expect(minutesLeft(undefined)).toBeNull();
    expect(minutesLeft(Number.NaN)).toBeNull();
  });
});
