// Text size is set as a percentage on the page root, so a book's own sizes only
// follow it when they are relative. Many books size their body text with
// keywords ("small") or px/pt, which stay fixed: rewrite those to rem as each
// section loads, so they grow and shrink with the reader's text size.

// Browser sizes for the keywords at the default 16px.
const KEYWORD_REM: Record<string, number> = {
  "xx-small": 0.5625,
  "x-small": 0.625,
  small: 0.8125,
  medium: 1,
  large: 1.125,
  "x-large": 1.5,
  "xx-large": 2,
  "xxx-large": 3,
};

const UNIT_REM: Record<string, number> = {
  px: 1 / 16,
  pt: 1 / 12,
  pc: 1,
  in: 6,
  cm: 6 / 2.54,
  mm: 0.6 / 2.54,
};

/** The rem size for a fixed font-size value, or undefined to leave it alone. */
export function relativeFontSize(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  const keyword = KEYWORD_REM[v];
  if (keyword !== undefined) return `${keyword}rem`;
  const m = /^(\d*\.?\d+)(px|pt|pc|in|cm|mm)$/.exec(v);
  if (!m) return undefined;
  const rem = Number(m[1]) * UNIT_REM[m[2]!]!;
  return `${Math.round(rem * 10000) / 10000}rem`;
}

function rewrite(style: CSSStyleDeclaration) {
  const next = relativeFontSize(style.getPropertyValue("font-size"));
  if (next) style.setProperty("font-size", next, style.getPropertyPriority("font-size"));
}

function rewriteRules(rules: CSSRuleList) {
  for (const rule of Array.from(rules)) {
    const style = (rule as CSSStyleRule).style;
    if (style) rewrite(style);
    const nested = (rule as CSSGroupingRule).cssRules;
    if (nested) rewriteRules(nested);
  }
}

/** Makes a loaded section's fixed font sizes follow the reader's text size. */
export function makeFontSizesRelative(doc: Document) {
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a sheet from another origin cannot be read
    }
    rewriteRules(rules);
  }
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[style*='font-size' i]"))) {
    rewrite(el.style);
  }
}
