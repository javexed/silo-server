import { describe, expect, it } from "vitest";

import { musicInitials, musicPlaceholder } from "./placeholder";

describe("music placeholder cover", () => {
  it("takes the first letter or digit of the first two words, without a leading The", () => {
    expect(musicInitials("Mule Variations")).toBe("MV");
    expect(musicInitials("The Heart Of Saturday Night")).toBe("HO");
    expect(musicInitials("  (What’s the Story) Morning Glory?")).toBe("WT");
    expect(musicInitials("8 Mile")).toBe("8M");
    expect(musicInitials("Waka/Jawaka")).toBe("WJ");
    expect(musicInitials("Ágætis byrjun")).toBe("ÁB");
    expect(musicInitials("Rain")).toBe("R");
    expect(musicInitials("…")).toBe("");
  });

  it("gives a title the same colours whatever its case and spacing", () => {
    const cover = musicPlaceholder("Lilith Fair");
    expect(musicPlaceholder("  lilith fair ")).toEqual({ ...cover, initials: "LF" });
    expect(cover.background).toMatch(/^#[0-9a-f]{6}$/);
    // Not every title lands on one colour.
    const colours = new Set(
      ["Rain Dogs", "Bone Machine", "Real Gone", "Small Change", "Alice", "Closing Time"].map(
        (title) => musicPlaceholder(title).background,
      ),
    );
    expect(colours.size).toBeGreaterThan(2);
  });
});
