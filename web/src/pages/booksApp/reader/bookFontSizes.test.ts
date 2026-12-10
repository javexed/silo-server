import { describe, expect, it, onTestFinished } from "vitest";

import { makeFontSizesRelative, relativeFontSize } from "./bookFontSizes";

describe("a book's fixed font sizes", () => {
  it("turns keywords and absolute units into rem", () => {
    expect(relativeFontSize("small")).toBe("0.8125rem");
    expect(relativeFontSize(" X-Small ")).toBe("0.625rem");
    expect(relativeFontSize("16px")).toBe("1rem");
    expect(relativeFontSize("9pt")).toBe("0.75rem");
  });

  it("leaves relative sizes alone", () => {
    for (const v of ["1.2em", "90%", "smaller", "larger", "1rem", "inherit", ""]) {
      expect(relativeFontSize(v)).toBeUndefined();
    }
  });

  it("rewrites a loaded section's style sheets and inline styles", () => {
    const doc = document;
    const style = doc.createElement("style");
    style.textContent =
      "p.normal { font-size: small; } h1 { font-size: 1.5em; } @media screen { p.note { font-size: 12px !important; } }";
    doc.head.append(style);
    doc.body.innerHTML = '<p style="font-size: 18pt">x</p>';
    onTestFinished(() => {
      style.remove();
      doc.body.innerHTML = "";
    });

    makeFontSizesRelative(doc);

    const rules = doc.styleSheets[0]!.cssRules;
    expect((rules[0] as CSSStyleRule).style.fontSize).toBe("0.8125rem");
    expect((rules[1] as CSSStyleRule).style.fontSize).toBe("1.5em");
    const note = ((rules[2] as CSSMediaRule).cssRules[0] as CSSStyleRule).style;
    expect(note.fontSize).toBe("0.75rem");
    expect(note.getPropertyPriority("font-size")).toBe("important");
    expect(doc.querySelector("p")!.style.fontSize).toBe("1.5rem");
  });
});
