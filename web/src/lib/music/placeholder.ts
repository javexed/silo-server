/**
 * The cover drawn for a music album that has no art: a colour and initials
 * taken from the album's title, so the same album looks the same on every
 * page and after every reload.
 */
export interface MusicPlaceholder {
  background: string;
  foreground: string;
  /** Up to two characters; empty for a title without a letter or digit. */
  initials: string;
}

/** Dark backgrounds with a light tone of the same hue for the initials. */
const PALETTE: readonly (readonly [background: string, foreground: string])[] = [
  ["#7a2e1f", "#f6d7c3"],
  ["#1f4e5f", "#cde8f0"],
  ["#5b4a1e", "#f3e6b8"],
  ["#2f2a5a", "#d9d4ff"],
  ["#1f5a3a", "#cff0dc"],
  ["#6a1f4a", "#f7cfe6"],
  ["#3a3a40", "#e8e8ee"],
  ["#7a5a12", "#fbe7b0"],
  ["#123f6a", "#cfe3ff"],
  ["#4a2a1a", "#f1d9c8"],
  ["#4f1f1f", "#ffd6d6"],
  ["#1d4d4a", "#c9f2ec"],
];

/** FNV-1a over the title's UTF-16 units: small, stable, and spread enough for twelve colours. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** The first letter or digit of each of a title's first two words, without a leading "The". */
export function musicInitials(title: string): string {
  return title
    .trim()
    .replace(/^the\s+/i, "")
    .split(/[\s/]+/)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toLocaleUpperCase();
}

/** The placeholder cover of the album or artist named `title`. */
export function musicPlaceholder(title: string): MusicPlaceholder {
  const key = title.trim().toLocaleLowerCase();
  const [background, foreground] = PALETTE[hash(key) % PALETTE.length]!;
  return { background, foreground, initials: musicInitials(title) };
}
