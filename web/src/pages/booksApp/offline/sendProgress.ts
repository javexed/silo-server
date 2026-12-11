import { markProgressSynced, type LocalProgress } from "@/lib/books/offlineStore";
import { queryClient } from "@/lib/query-client";
import { captureEbookProgressIntent } from "@/reader/ebookProgressApi";
import { cacheEbookReaderProgress, saveEbookReaderProgress } from "@/reader/FoliateBookReader";

/** Sends a save made on this device to the server, when signed in and online. */
export async function sendProgress(entry: LocalProgress): Promise<boolean> {
  const intent = captureEbookProgressIntent({
    file_id: entry.fileId,
    location: entry.location,
    progress: entry.progress,
  });
  if (!intent || intent.profileContext.profileId !== entry.profileId) return false;
  intent.body.updated_at = entry.updatedAt;
  try {
    const saved = await saveEbookReaderProgress(entry.contentId, intent);
    // The book's page shows Continue reading and the percentage from this.
    cacheEbookReaderProgress(queryClient, entry.contentId, saved);
    await markProgressSynced(entry);
    return true;
  } catch {
    return false;
  }
}
