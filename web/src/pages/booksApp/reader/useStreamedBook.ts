import { useCallback, useEffect, useState } from "react";

import { captureProfileRequestContext } from "@/api/client";
import type { FileVersion } from "@/api/types";
import {
  fetchBookFile,
  openRemoteBookFile,
  RangesUnsupportedError,
  type FetchProgress,
} from "@/lib/books/bookFile";
import { downloadKey, type DownloadedBook } from "@/lib/books/offlineStore";
import type { RemoteBookFile } from "@/lib/books/remoteBookFile";
import { readerFileFormat } from "@/reader/FoliateBookReader";

/** A book for the reader: downloaded, fetched whole, or read in pieces from the server. */
export type ReaderBook = Omit<DownloadedBook, "file"> & { file: Blob | RemoteBookFile };

/** Formats read in byte ranges: a zip the engine reads entry by entry. */
const RANGE_FORMATS = new Set(["epub"]);

export type StreamedBookSource = { contentId: string; title: string; file: FileVersion };

type Fetched = {
  id: string;
  progress: FetchProgress | null;
  book: ReaderBook | null;
  failed: boolean;
};

/**
 * A book that is not on the device, fetched for Silo Books' reader with its
 * progress shown, so a slow connection does not look like a reader that hangs.
 * It is read like a downloaded book but not kept. An EPUB is read in byte
 * ranges, so it opens without waiting for the whole file.
 */
export function useStreamedBook(source: StreamedBookSource | null): {
  progress: FetchProgress | null;
  book: ReaderBook | null;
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
    const fileName = file.file_name || `${title}.${format || "ebook"}`;
    const whole = () =>
      fetchBookFile(
        contentId,
        file.file_id,
        context,
        (progress) => update({ progress, book: null, failed: false }),
        controller.signal,
      );
    // An EPUB opens once its first chapter has come; the rest follows behind.
    const opened: Promise<Blob | RemoteBookFile> = RANGE_FORMATS.has(format)
      ? openRemoteBookFile(contentId, file.file_id, fileName, context, controller.signal).catch(
          (error: unknown) => {
            if (error instanceof RangesUnsupportedError) return whole();
            throw error;
          },
        )
      : whole();
    opened.then(
      (data) =>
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
            fileName,
            file: data,
            cover: null,
            size: data.size,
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
