import { v2 } from "@/api/v2/request";
import { getDownloadedBook, getVoicePack } from "@/lib/books/offlineStore";
import { chosenServerVoice } from "../reader/useReadAloud";
import { bookSentences, voiceEstimate } from "./bookSentences";
import { booksProfileId } from "./downloads";
import { startVoicePack } from "./voicePack";

/** A downloaded book's voice as it would be prepared: its sentences, the voice, how long and how big. */
export type VoicePlan = {
  fileId: number;
  texts: string[];
  voice: string;
  minutes: number;
  bytes: number;
};

/** The server's voices (GET /api/v2/ebooks/voices). */
export type OfferedVoices = { voices: readonly string[]; default_voice?: string };

/** Reads the downloaded book's sentences for its voice, in the voice this reader has chosen. */
export async function planVoice(contentId: string, offered: OfferedVoices): Promise<VoicePlan> {
  const profileId = booksProfileId();
  const book = profileId ? await getDownloadedBook(profileId, contentId) : undefined;
  if (!book) throw new Error("not downloaded");
  const texts = await bookSentences(book.file, book.fileName, book.format);
  if (texts.length === 0) throw new Error("no text");
  return { fileId: book.fileId, texts, voice: chosenServerVoice(offered), ...voiceEstimate(texts) };
}

/**
 * After a book is downloaded: its voice too, when the server is set to give
 * downloaded books their voice (ai.read_aloud_download_voice).
 */
export async function voiceWithDownload(contentId: string): Promise<void> {
  const voices = await v2("GET /api/v2/ebooks/voices");
  if (!voices.available || !voices.with_downloads) return;
  const profileId = booksProfileId();
  if (!profileId || (await getVoicePack(profileId, contentId))) return;
  const plan = await planVoice(contentId, voices);
  await startVoicePack({ contentId, ...plan });
}
