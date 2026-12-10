import {
  DEFAULT_READER_SETTINGS,
  READER_FONT_STACKS,
  normalizeReaderSettings,
  type ReaderSettings,
  type ReaderTheme,
} from "@/reader/FoliateBookReader";
import { storage } from "@/utils/storage";

/*
 * Silo Books' reader keeps its settings in this browser, apart from the full
 * site's reader: a phone's text size and margins are not a desktop's, and the
 * full site's reader saves its settings per book on the server.
 */

/** The page colours the reading engine has, in the order the reader offers them. */
export const BOOKS_READER_THEMES: readonly ReaderTheme[] = ["light", "sepia", "dark"];

/** The colours of the page around the book, matching the engine's (reader/FoliateBookReader.tsx). */
export const BOOKS_READER_PAGE: Record<ReaderTheme, { background: string; foreground: string }> = {
  light: { background: "#ffffff", foreground: "#171717" },
  sepia: { background: "#f4ecd8", foreground: "#2f261b" },
  dark: { background: "#111827", foreground: "#f8fafc" },
};

export const BOOKS_READER_FONTS = {
  original: READER_FONT_STACKS.inherit,
  serif: READER_FONT_STACKS.serif,
  sans: READER_FONT_STACKS.sans,
} as const;
export type BooksReaderFont = keyof typeof BOOKS_READER_FONTS;

export const BOOKS_READER_SPACING = { compact: 1.4, normal: 1.65, relaxed: 1.9 } as const;
export type BooksReaderSpacing = keyof typeof BOOKS_READER_SPACING;

export const BOOKS_READER_MARGINS = { narrow: 12, normal: 24, wide: 44 } as const;
export type BooksReaderMargins = keyof typeof BOOKS_READER_MARGINS;

/** Text sizes, in percent of the book's own, that the smaller and larger buttons step through. */
export const BOOKS_READER_TEXT_SIZES = [80, 90, 100, 112, 125, 140, 160, 180, 200] as const;

/** What a phone starts with: one column, the book's own font, a little larger. */
export const BOOKS_READER_DEFAULTS: ReaderSettings = {
  ...DEFAULT_READER_SETTINGS,
  spread: "none",
  margin: BOOKS_READER_MARGINS.normal,
};

export function loadBooksReaderSettings(): ReaderSettings {
  const saved = storage.get(storage.KEYS.BOOKS_APP_READER_SETTINGS);
  if (!saved) return BOOKS_READER_DEFAULTS;
  try {
    return normalizeReaderSettings({
      ...BOOKS_READER_DEFAULTS,
      ...(JSON.parse(saved) as Partial<ReaderSettings>),
    });
  } catch {
    return BOOKS_READER_DEFAULTS;
  }
}

export function saveBooksReaderSettings(settings: ReaderSettings): void {
  storage.set(storage.KEYS.BOOKS_APP_READER_SETTINGS, JSON.stringify(settings));
}

/** The next text size up or down from `size`, or `size` at either end. */
export function stepTextSize(size: number, direction: 1 | -1): number {
  const sizes = BOOKS_READER_TEXT_SIZES;
  if (direction > 0) return sizes.find((step) => step > size) ?? sizes[sizes.length - 1]!;
  return [...sizes].reverse().find((step) => step < size) ?? sizes[0]!;
}

/** Which of `choices` `value` is, or the one nearest to it. */
export function nearestChoice<K extends string>(choices: Record<K, number>, value: number): K {
  let best: K | undefined;
  for (const key of Object.keys(choices) as K[]) {
    if (best === undefined || Math.abs(choices[key] - value) < Math.abs(choices[best] - value)) {
      best = key;
    }
  }
  return best!;
}

/** Which of the offered fonts `family` is; a font the full site's reader chose counts as the book's own. */
export function fontOf(family: string): BooksReaderFont {
  if (family === BOOKS_READER_FONTS.serif) return "serif";
  if (family === BOOKS_READER_FONTS.sans) return "sans";
  return "original";
}
