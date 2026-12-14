// Silo Books' downloads: books kept on this device to read with no connection,
// and the place reached in them, waiting to be sent to the server. IndexedDB
// database "silo-books"; every record is the profile's own. Files are kept as
// bytes (ArrayBuffer), not Blobs, which WebKit can refuse to store; a book's
// file is in a store of its own so that listing books does not load them.
// A book downloaded with its voice also has a voice pack (the sentences and
// how far they are collected) and the audio of each sentence.

const DB_NAME = "silo-books";
const DB_VERSION = 2;
const BOOKS = "books";
const FILES = "files";
const PROGRESS = "progress";
const VOICE_PACKS = "voicePacks";
const VOICE_CLIPS = "voiceClips";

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
      if (!db.objectStoreNames.contains(VOICE_PACKS)) {
        db.createObjectStore(VOICE_PACKS, { keyPath: "key" }).createIndex("profileId", "profileId");
      }
      if (!db.objectStoreNames.contains(VOICE_CLIPS)) {
        db.createObjectStore(VOICE_CLIPS, { keyPath: "key" }).createIndex("book", "book");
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
  await finished(tx);
  await removeVoicePack(profileId, contentId);
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB transaction aborted"));
  });
}

/**
 * A downloaded book's voice: its sentences, as the reader splits them, sent
 * to the server to be said, and how far their audio is kept on this device.
 */
export type VoicePack = {
  key: string;
  profileId: string;
  contentId: string;
  fileId: number;
  /** The voice the server prepares it in. */
  voice: string;
  texts: string[];
  /** As the server last told it. */
  state: "queued" | "preparing" | "waiting" | "done";
  /** Sentences the server has said. */
  said: number;
  /** Sentences kept on this device. */
  kept: number;
  /** The sentence to collect from next. */
  next: number;
  /** Bytes of audio kept. */
  bytes: number;
  startedAt: string;
};

/** One sentence's audio and when each word starts and ends. */
export type VoiceClip = {
  index: number;
  voice: string;
  audio: Blob;
  words: { text: string; start: number; end: number }[];
};

type StoredClip = Omit<VoiceClip, "audio"> & {
  key: string;
  book: string;
  data: ArrayBuffer;
  type: string;
};

const clipKey = (book: string, index: number) => `${book}\u0000${index}`;

export async function getVoicePack(
  profileId: string,
  contentId: string,
): Promise<VoicePack | undefined> {
  return done<VoicePack | undefined>(
    (await store(VOICE_PACKS, "readonly")).get(downloadKey(profileId, contentId)),
  );
}

export async function listVoicePacks(profileId: string): Promise<VoicePack[]> {
  return done<VoicePack[]>(
    (await store(VOICE_PACKS, "readonly")).index("profileId").getAll(profileId),
  );
}

export async function saveVoicePack(pack: VoicePack): Promise<void> {
  await done((await store(VOICE_PACKS, "readwrite")).put(pack));
}

/** Keeps clips and the pack's new count in one go, so they never disagree. */
export async function saveVoiceClips(
  pack: VoicePack,
  clips: readonly VoiceClip[],
): Promise<VoicePack> {
  const stored = await Promise.all(
    clips.map(
      async ({ audio, ...clip }): Promise<StoredClip> => ({
        ...clip,
        key: clipKey(pack.key, clip.index),
        book: pack.key,
        data: await audio.arrayBuffer(),
        type: audio.type,
      }),
    ),
  );
  const db = await open();
  const tx = db.transaction([VOICE_PACKS, VOICE_CLIPS], "readwrite");
  const clipsStore = tx.objectStore(VOICE_CLIPS);
  const current = await done<VoicePack | undefined>(tx.objectStore(VOICE_PACKS).get(pack.key));
  if (!current) {
    tx.abort();
    throw new Error("voice pack removed");
  }
  let { kept, bytes } = current;
  for (const clip of stored) {
    const before = await done<number>(clipsStore.count(clip.key));
    if (before === 0) {
      kept++;
      bytes += clip.data.byteLength;
    }
    clipsStore.put(clip);
  }
  const next = { ...current, ...pack, kept, bytes };
  tx.objectStore(VOICE_PACKS).put(next);
  await finished(tx);
  return next;
}

export async function getVoiceClip(book: string, index: number): Promise<VoiceClip | undefined> {
  const stored = await done<StoredClip | undefined>(
    (await store(VOICE_CLIPS, "readonly")).get(clipKey(book, index)),
  );
  if (!stored) return undefined;
  const { data, type, key: _key, book: _book, ...clip } = stored;
  return { ...clip, audio: new Blob([data], { type }) };
}

/** Which sentences are kept, by index. */
export async function keptVoiceClips(book: string): Promise<Set<number>> {
  const keys = await done<IDBValidKey[]>(
    (await store(VOICE_CLIPS, "readonly")).index("book").getAllKeys(book),
  );
  return new Set(keys.map((key) => Number(String(key).split("\u0000")[1])));
}

export async function removeVoicePack(profileId: string, contentId: string): Promise<void> {
  const key = downloadKey(profileId, contentId);
  const db = await open();
  const tx = db.transaction([VOICE_PACKS, VOICE_CLIPS], "readwrite");
  tx.objectStore(VOICE_PACKS).delete(key);
  const clips = tx.objectStore(VOICE_CLIPS);
  const keys = await done<IDBValidKey[]>(clips.index("book").getAllKeys(key));
  for (const clip of keys) clips.delete(clip);
  await finished(tx);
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
