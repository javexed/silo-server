import { readerMimeType } from "@/reader/FoliateBookReader";
import { ssmlToSpoken } from "../reader/readAloud";

/** At most this many characters a sentence, as the server takes (booksvoice.MaxTextRunes). */
const MAX_SENTENCE = 4000;

type TTSInstance = { start(): string | undefined; next(): string | undefined };

/**
 * Every sentence of a book in reading order, split as the reader splits it
 * when reading aloud (foliate's read-aloud module, then ssmlToSpoken), so
 * audio said for these is found again by its text while listening. The book
 * is opened without being shown.
 */
export async function bookSentences(
  file: Blob,
  fileName: string,
  format: string,
): Promise<string[]> {
  const [{ DocumentLoader }, { TTS }, { textWalker }] = await Promise.all([
    import("@/reader/readest/libs/document"),
    import("foliate-js/tts.js") as Promise<{
      TTS: new (
        doc: Document,
        walker: unknown,
        filter: undefined,
        highlight: () => void,
        granularity: string,
      ) => TTSInstance;
    }>,
    import("foliate-js/text-walker.js") as Promise<{ textWalker: unknown }>,
  ]);
  const { book } = await new DocumentLoader(
    new File([file], fileName, { type: file.type || readerMimeType(format) }),
  ).open();
  const sentences: string[] = [];
  try {
    for (const section of book.sections) {
      if (section.linear === "no") continue;
      const doc = await section.createDocument().catch(() => null);
      if (!doc) continue;
      const tts = new TTS(doc, textWalker, undefined, () => {}, "sentence");
      for (let ssml = tts.start(); ssml !== undefined; ssml = tts.next()) {
        for (const part of ssmlToSpoken(ssml).parts) {
          if (part.text.length <= MAX_SENTENCE) sentences.push(part.text);
        }
      }
      // Let the page breathe between chapters: a long book takes a while.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    (book as { destroy?: () => void }).destroy?.();
  }
  return sentences;
}

/** Spoken characters a minute, at the voices' usual pace. */
const CHARS_PER_MINUTE = 900;
/** AAC as the voice server makes it: about this many bytes a minute. */
const BYTES_PER_MINUTE = 0.3 * 1024 * 1024;

/** How long the book takes to say, and the room its audio takes, roughly. */
export function voiceEstimate(sentences: readonly string[]): { minutes: number; bytes: number } {
  const chars = sentences.reduce((sum, text) => sum + text.length, 0);
  const minutes = Math.max(1, Math.round(chars / CHARS_PER_MINUTE));
  return { minutes, bytes: minutes * BYTES_PER_MINUTE };
}
