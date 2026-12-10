// Silo Books' downloads: books kept on this device to read with no connection,
// and the place reached in them, waiting to be sent to the server. IndexedDB
// database "silo-books"; every record is the profile's own. Files are kept as
// bytes (ArrayBuffer), not Blobs, which WebKit can refuse to store; a book's
// file is in a store of its own so that listing books does not load them.

const DB_NAME = "silo-books";
const DB_VERSION = 1;
const BOOKS = "books";
const FILES = "files";
const PROGRESS = "progress";

export type DownloadedBook = {
  key: string;
  profileId: string;
  contentId: string;
  title: string;
  authors: string[];
  format: string;
  fileId: number;
  fileName: string;
  file: Blob;
  cover: Blob | null;
  size: number;
  downloadedAt: string;
};

/** A downloaded book without its file, for lists. */
export type DownloadedBookSummary = Omit<DownloadedBook, "file">;

type StoredBook = Omit<DownloadedBookSummary, "cover"> & {
  cover: { data: ArrayBuffer; type: string } | null;
};
type StoredFile = { key: string; data: ArrayBuffer; type: string };

export type LocalProgress = {
  key: string;
  profileId: string;
  contentId: string;
  fileId: number;
  location: string;
  progress: number;
  updatedAt: string;
  /** Whether the server has it. */
  synced: boolean;
};

export function downloadKey(profileId: string, contentId: string): string {
  return `${profileId}:${contentId}`;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BOOKS)) {
        db.createObjectStore(BOOKS, { keyPath: "key" }).createIndex("profileId", "profileId");
      }
      if (!db.objectStoreNames.contains(FILES)) {
        db.createObjectStore(FILES, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(PROGRESS)) {
        db.createObjectStore(PROGRESS, { keyPath: "key" }).createIndex("profileId", "profileId");
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the database closes this connection.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error ?? new Error("indexedDB open failed"));
    };
  });
  return opening;
}

/** A request's result, typed by the caller (IndexedDB stores untyped records). */
function done<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error ?? new Error("indexedDB request failed"));
  });
}

async function store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export function offlineStoreAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function summaryOf(stored: StoredBook): DownloadedBookSummary {
  const { cover, ...rest } = stored;
  return { ...rest, cover: cover ? new Blob([cover.data], { type: cover.type }) : null };
}

export async function saveDownloadedBook(book: DownloadedBook): Promise<void> {
  const { file, cover, ...rest } = book;
  const [data, coverData] = await Promise.all([file.arrayBuffer(), cover?.arrayBuffer()]);
  const db = await open();
  const tx = db.transaction([BOOKS, FILES], "readwrite");
  const stored: StoredBook = {
    ...rest,
    cover: cover && coverData ? { data: coverData, type: cover.type } : null,
  };
  const file_: StoredFile = { key: book.key, data, type: file.type };
  tx.objectStore(FILES).put(file_);
  tx.objectStore(BOOKS).put(stored);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB write aborted"));
  });
}

export async function getDownloadedBook(
  profileId: string,
  contentId: string,
): Promise<DownloadedBook | undefined> {
  const key = downloadKey(profileId, contentId);
  const [stored, file] = await Promise.all([
    done<StoredBook | undefined>((await store(BOOKS, "readonly")).get(key)),
    done<StoredFile | undefined>((await store(FILES, "readonly")).get(key)),
  ]);
  if (!stored || !file) return undefined;
  return { ...summaryOf(stored), file: new Blob([file.data], { type: file.type }) };
}

/** Whether a book is downloaded, without loading its file. */
export async function hasDownloadedBook(profileId: string, contentId: string): Promise<boolean> {
  const count = await done<number>(
    (await store(BOOKS, "readonly")).count(downloadKey(profileId, contentId)),
  );
  return count > 0;
}

export async function listDownloadedBooks(profileId: string): Promise<DownloadedBookSummary[]> {
  const books = await done<StoredBook[]>(
    (await store(BOOKS, "readonly")).index("profileId").getAll(profileId),
  );
  return books.map(summaryOf).sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
}

export async function removeDownloadedBook(profileId: string, contentId: string): Promise<void> {
  const key = downloadKey(profileId, contentId);
  const db = await open();
  const tx = db.transaction([BOOKS, FILES], "readwrite");
  tx.objectStore(BOOKS).delete(key);
  tx.objectStore(FILES).delete(key);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB delete failed"));
  });
}

export async function getLocalProgress(
  profileId: string,
  contentId: string,
): Promise<LocalProgress | undefined> {
  return done<LocalProgress | undefined>(
    (await store(PROGRESS, "readonly")).get(downloadKey(profileId, contentId)),
  );
}

export async function saveLocalProgress(progress: LocalProgress): Promise<void> {
  await done((await store(PROGRESS, "readwrite")).put(progress));
}

export async function listUnsyncedProgress(profileId: string): Promise<LocalProgress[]> {
  const all = await done<LocalProgress[]>(
    (await store(PROGRESS, "readonly")).index("profileId").getAll(profileId),
  );
  return all.filter((entry) => !entry.synced);
}

/** Marks a save as sent, unless a newer one was made meanwhile. */
export async function markProgressSynced(entry: LocalProgress): Promise<void> {
  const current = await getLocalProgress(entry.profileId, entry.contentId);
  if (!current || current.updatedAt !== entry.updatedAt) return;
  await saveLocalProgress({ ...current, synced: true });
}

/** Which place to open at: the newer of this device's and the server's. */
export function newerProgress<L extends { updatedAt: string }, S extends { updated_at?: string }>(
  local: L | null | undefined,
  server: S | null | undefined,
): "local" | "server" | null {
  if (!local && !server) return null;
  if (!local) return "server";
  if (!server) return "local";
  const serverTime = Date.parse(server.updated_at ?? "");
  const localTime = Date.parse(local.updatedAt);
  if (!Number.isFinite(serverTime)) return "local";
  if (!Number.isFinite(localTime)) return "server";
  return localTime >= serverTime ? "local" : "server";
}
