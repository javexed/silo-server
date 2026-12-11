import { useCallback, useEffect, useState } from "react";

import { captureProfileRequestContext } from "@/api/client";
import type { FileVersion } from "@/api/types";
import { fetchBookFile, type FetchProgress } from "@/lib/books/bookFile";
import { downloadKey, type DownloadedBook } from "@/lib/books/offlineStore";
import { readerFileFormat } from "@/reader/FoliateBookReader";

export type StreamedBookSource = { contentId: string; title: string; file: FileVersion };

type Fetched = {
  id: string;
  progress: FetchProgress | null;
  book: DownloadedBook | null;
  failed: boolean;
};

/**
 * A book that is not on the device, fetched for Silo Books' reader with its
 * progress shown, so a slow connection does not look like a reader that hangs.
 * It is read like a downloaded book but not kept.
 */
export function useStreamedBook(source: StreamedBookSource | null): {
  progress: FetchProgress | null;
  book: DownloadedBook | null;
  failed: boolean;
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<Fetched | null>(null);
  const contentId = source?.contentId;
  const title = source?.title;
  const file = source?.file;
  const id = contentId && file ? `${contentId}:${file.file_id}:${attempt}` : "";

  useEffect(() => {
    if (!id || !contentId || !file || title === undefined) return;
    const controller = new AbortController();
    const context = captureProfileRequestContext();
    const update = (next: Omit<Fetched, "id">) => {
      if (!controller.signal.aborted) setFetched({ id, ...next });
    };
    if (!context) {
      queueMicrotask(() => update({ progress: null, book: null, failed: true }));
      return () => controller.abort();
    }
    const format = readerFileFormat(file);
    fetchBookFile(
      contentId,
      file.file_id,
      context,
      (progress) => update({ progress, book: null, failed: false }),
      controller.signal,
    ).then(
      (blob) =>
        update({
          progress: null,
          failed: false,
          book: {
            key: downloadKey(context.profileId, contentId),
            profileId: context.profileId,
            contentId,
            title,
            authors: [],
            format,
            fileId: file.file_id,
            fileName: file.file_name || `${title}.${format || "ebook"}`,
            file: blob,
            cover: null,
            size: blob.size,
            downloadedAt: new Date().toISOString(),
          },
        }),
      () => update({ progress: null, book: null, failed: true }),
    );
    return () => controller.abort();
  }, [id, contentId, file, title]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = fetched && fetched.id === id ? fetched : null;
  return {
    progress: current?.progress ?? null,
    book: current?.book ?? null,
    failed: current?.failed ?? false,
    retry,
  };
}
