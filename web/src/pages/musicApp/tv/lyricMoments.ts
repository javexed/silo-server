import { LYRIC_LEAD_MS, type MusicLyrics } from "@/hooks/queries/musicLyrics";

// Synced lyrics give a line its time and no more. To show a line word by word
// as it is sung, the words' times are guessed: spread over the line's own
// time, a longer word taking longer. It is a guess: a singer who holds the
// first word of a line is ahead of the screen for a moment.

/** A word of a line, and when it is taken to be sung, in milliseconds into the track. */
export interface LyricWord {
  text: string;
  startMs: number;
}

/** No line is taken to be sung slower than this for each of its letters, nor faster than the whole. */
const SLOWEST_MS_PER_LETTER = 260;
const SHORTEST_LINE_MS = 1200;
const LONGEST_LINE_MS = 12_000;
/** A line stays this long after its last word, and then gives way when the next is not near. */
const LINGER_MS = 3500;
const NEAR_MS = 2500;

const letters = (word: string) => Math.max(1, Array.from(word).length);

/**
 * The words of line `index`, each with its time, and when the line has been
 * sung. A line has until the next one starts, and no longer than its letters
 * could take: what follows a line before an instrumental passage is not it.
 */
export function lyricLineWords(
  lyrics: MusicLyrics,
  index: number,
): { words: LyricWord[]; endMs: number } {
  const line = lyrics.lines[index];
  const startMs = line?.startMs ?? 0;
  const texts = line?.text.split(/\s+/).filter(Boolean) ?? [];
  if (texts.length === 0) return { words: [], endMs: startMs };
  // A word's weight is its letters and the breath after it.
  const weights = texts.map((text) => letters(text) + 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const nextMs = lyrics.lines[index + 1]?.startMs;
  const sungMs = Math.min(
    nextMs !== undefined && nextMs > startMs ? nextMs - startMs : LONGEST_LINE_MS,
    Math.max(SHORTEST_LINE_MS, Math.min(LONGEST_LINE_MS, total * SLOWEST_MS_PER_LETTER)),
  );
  let before = 0;
  const words = texts.map((text, at) => {
    const word = { text, startMs: Math.round(startMs + (before / total) * sungMs) };
    before += weights[at]!;
    return word;
  });
  return { words, endMs: startMs + sungMs };
}

/**
 * What a screen that follows the lyrics shows at one moment:
 * - `before`: the first line has not come;
 * - `line`: line `index` is being sung, `sung` of its words so far;
 * - `gap`: nothing is sung: a pause written into the lyrics, or a line long over;
 * - `after`: the last line is over.
 * `next` is the line with words that follows, or -1.
 */
export interface LyricMoment {
  mode: "before" | "line" | "gap" | "after";
  index: number;
  next: number;
  sung: number;
}

/** The moment `seconds` into the track; null for lyrics that are not synced. */
export function lyricMoment(lyrics: MusicLyrics, seconds: number): LyricMoment | null {
  if (!lyrics.synced) return null;
  const { lines } = lyrics;
  const now = seconds * 1000 + LYRIC_LEAD_MS;
  let index = -1;
  while (index + 1 < lines.length && (lines[index + 1]!.startMs ?? 0) <= now) index += 1;
  let next = index + 1;
  while (next < lines.length && lines[next]!.text === "") next += 1;
  if (next >= lines.length) next = -1;
  if (index < 0) return { mode: "before", index, next, sung: 0 };

  const { words, endMs } = lyricLineWords(lyrics, index);
  const over = words.length === 0 || now > endMs + LINGER_MS;
  if (over && next < 0) return { mode: "after", index, next, sung: 0 };
  if (words.length === 0 || (over && lines[next]!.startMs! - now > NEAR_MS)) {
    return { mode: "gap", index, next, sung: 0 };
  }
  let sung = 0;
  while (sung < words.length && words[sung]!.startMs <= now) sung += 1;
  return { mode: "line", index, next, sung };
}

export function sameLyricMoment(a: LyricMoment | null, b: LyricMoment | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.mode === b.mode &&
      a.index === b.index &&
      a.next === b.next &&
      a.sung === b.sung)
  );
}
