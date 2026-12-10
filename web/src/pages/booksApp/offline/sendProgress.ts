import { markProgressSynced, type LocalProgress } from "@/lib/books/offlineStore";
import { captureEbookProgressIntent } from "@/reader/ebookProgressApi";
import { saveEbookReaderProgress } from "@/reader/FoliateBookReader";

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
    await saveEbookReaderProgress(entry.contentId, intent);
    await markProgressSynced(entry);
    return true;
  } catch {
    return false;
  }
}
