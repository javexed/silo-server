import { useCallback, useEffect, useState } from "react";

import { captureProfileRequestContext } from "@/api/client";
import type { FileVersion } from "@/api/types";
import { readEbookBlob } from "@/api/v2/ebookFile";
import { keepBooksAppOffline } from "@/lib/books/offlineApp";
import {
  getDownloadedBook,
  hasDownloadedBook,
  listDownloadedBooks,
  offlineStoreAvailable,
  removeDownloadedBook,
  saveDownloadedBook,
  type DownloadedBook,
  type DownloadedBookSummary,
} from "@/lib/books/offlineStore";
import { readerFileFormat, readerMimeType } from "@/reader/FoliateBookReader";
import { storage } from "@/utils/storage";

const CHANGED = "silo-books-downloads";

/** The profile whose downloads are shown: the signed-in one, else the last one (offline). */
export function booksProfileId(): string | null {
  return captureProfileRequestContext()?.profileId ?? storage.get(storage.KEYS.PROFILE_ID);
}

export type BookToDownload = {
  contentId: string;
  title: string;
  authors: string[];
  posterUrl?: string | null;
  file: FileVersion;
};

async function coverOf(url: string | null | undefined): Promise<Blob | null> {
  if (!url) return null;
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

/**
 * Loads once what reading offline needs, so the app's worker keeps it: the
 * offline pages, the reader, the engine and this book's format.
 */
async function loadForOffline(file: Blob, fileName: string, format: string): Promise<void> {
  await Promise.all([
    import("./BooksOffline"),
    import("./BooksDownloads"),
    import("../reader/BooksReader"),
    import("../reader/LocalBookReader"),
    import("foliate-js/view.js"),
    import("foliate-js/paginator.js"),
    import("foliate-js/tts.js"),
  ]);
  const { DocumentLoader } = await import("@/reader/readest/libs/document");
  const { book } = await new DocumentLoader(
    new File([file], fileName, { type: file.type || readerMimeType(format) }),
  ).open();
  (book as { destroy?: () => void }).destroy?.();
}

export async function downloadBook(book: BookToDownload): Promise<void> {
  const context = captureProfileRequestContext();
  if (!context) throw new Error("no profile");
  const format = readerFileFormat(book.file);
  const fileName = book.file.file_name || `${book.title}.${format || "ebook"}`;
  const [file, cover] = await Promise.all([
    readEbookBlob(book.contentId, book.file.file_id, context),
    coverOf(book.posterUrl),
  ]);
  await saveDownloadedBook({
    key: `${context.profileId}:${book.contentId}`,
    profileId: context.profileId,
    contentId: book.contentId,
    title: book.title,
    authors: book.authors,
    format,
    fileId: book.file.file_id,
    fileName,
    file,
    cover,
    size: file.size,
    downloadedAt: new Date().toISOString(),
  });
  window.dispatchEvent(new Event(CHANGED));
  // Ask the browser not to clear the books when space runs short.
  void navigator.storage?.persist?.().catch(() => false);
  // Its voice too, when the server gives downloaded books theirs.
  void import("./voicePlan")
    .then(({ voiceWithDownload }) => voiceWithDownload(book.contentId))
    .catch(() => undefined);
  // The book is kept; keeping the app's own files goes on in the background.
  void (async () => {
    await keepBooksAppOffline().catch(() => undefined);
    await loadForOffline(file, fileName, format).catch(() => undefined);
    await keepBooksAppOffline().catch(() => undefined);
  })();
}

export async function removeDownload(contentId: string): Promise<void> {
  const profileId = booksProfileId();
  if (!profileId) return;
  // The book's voice goes with it, on the server too.
  const { removeVoice } = await import("./voicePack");
  await removeVoice(contentId).catch(() => undefined);
  await removeDownloadedBook(profileId, contentId);
  window.dispatchEvent(new Event(CHANGED));
}

function useDownloadsChanged(callback: () => void) {
  useEffect(() => {
    window.addEventListener(CHANGED, callback);
    return () => window.removeEventListener(CHANGED, callback);
  }, [callback]);
}

/** This profile's downloaded books (none when there is no profile or no storage). */
function listForProfile(): Promise<DownloadedBookSummary[]> {
  const profileId = booksProfileId();
  if (!profileId || !offlineStoreAvailable()) return Promise.resolve([]);
  return listDownloadedBooks(profileId).catch(() => []);
}

/** A book as downloaded by this profile, or undefined. */
function findForProfile(contentId: string): Promise<DownloadedBook | undefined> {
  const profileId = booksProfileId();
  if (!profileId || !contentId || !offlineStoreAvailable()) return Promise.resolve(undefined);
  return getDownloadedBook(profileId, contentId).catch(() => undefined);
}

/** The profile's downloaded books, newest first; undefined while loading. */
export function useDownloadedBooks(): DownloadedBookSummary[] | undefined {
  const [books, setBooks] = useState<DownloadedBookSummary[] | undefined>(undefined);
  const load = useCallback(() => {
    void listForProfile().then(setBooks);
  }, []);
  useEffect(load, [load]);
  useDownloadsChanged(load);
  return books;
}

/**
 * The device's room for downloads: free space as the browser gives it, and
 * whether it has agreed to keep them when space runs short (asked again here
 * when it has not; a Home Screen app is usually granted it).
 */
export type DownloadRoom = { free: number | null; kept: boolean | null };

export function useDownloadRoom(books: DownloadedBookSummary[] | undefined): DownloadRoom {
  const [room, setRoom] = useState<DownloadRoom>({ free: null, kept: null });
  const count = books?.length ?? 0;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const manager = navigator.storage;
      const estimate = await manager?.estimate?.().catch(() => undefined);
      let kept = (await manager?.persisted?.().catch(() => undefined)) ?? null;
      if (kept === false && count > 0) {
        kept = (await manager?.persist?.().catch(() => undefined)) ?? false;
      }
      const free =
        estimate?.quota !== undefined ? Math.max(0, estimate.quota - (estimate.usage ?? 0)) : null;
      if (!cancelled) setRoom({ free, kept });
    })();
    return () => {
      cancelled = true;
    };
  }, [count]);
  return room;
}

export type DownloadState = "unknown" | "none" | "downloading" | "downloaded" | "failed";

/** A book's download, and the means to start or remove it. */
export function useBookDownload(contentId: string) {
  const [state, setState] = useState<DownloadState>("unknown");
  const check = useCallback(() => {
    const profileId = booksProfileId();
    const lookup =
      profileId && offlineStoreAvailable()
        ? hasDownloadedBook(profileId, contentId).catch(() => false)
        : Promise.resolve(false);
    void lookup.then((kept) =>
      setState((current) => (current === "downloading" ? current : kept ? "downloaded" : "none")),
    );
  }, [contentId]);
  useEffect(check, [check]);
  useDownloadsChanged(check);

  const start = useCallback(async (book: BookToDownload) => {
    setState("downloading");
    try {
      await downloadBook(book);
      setState("downloaded");
    } catch {
      setState("failed");
    }
  }, []);
  const remove = useCallback(async () => {
    await removeDownload(contentId);
    setState("none");
  }, [contentId]);
  return { state, start, remove };
}

/** The book as downloaded to this device, for the reader; "none" when it is not. */
export function useLocalBook(contentId: string): {
  state: "loading" | "none" | "found";
  book: DownloadedBook | null;
} {
  const [found, setFound] = useState<{ id: string; book: DownloadedBook | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void findForProfile(contentId).then((book) => {
      if (!cancelled) setFound({ id: contentId, book: book ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [contentId]);
  if (!found || found.id !== contentId) return { state: "loading", book: null };
  return found.book ? { state: "found", book: found.book } : { state: "none", book: null };
}
