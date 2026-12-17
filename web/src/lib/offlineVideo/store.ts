/**
 * Titles downloaded into the web app for watching offline: one directory per
 * download in the origin private file system (OPFS), under `silo-downloads/`.
 *
 *   <download id>/entry.json   what is known about it (OfflineEntry)
 *   <download id>/media        the video, written in ranges as it arrives
 *   <download id>/poster       artwork, when the server had any
 *   <download id>/sub-<n>      text subtitles as the server sent them
 *
 * Files are read on the page with `getFile()`, which hands out a disk-backed
 * File, so a film never has to fit in memory. Writes go through a worker
 * (opfs.worker.ts); see docs/architecture/web-offline-downloads.md.
 */
import type { components } from "@/api/v2/schema";
import { storage } from "@/utils/storage";

export type DownloadManifest = components["schemas"]["DownloadManifest"];

const ROOT = "silo-downloads";
const ENTRY = "entry.json";
/** The copy written first, so a crash mid-write never loses the entry. */
const ENTRY_COPY = "entry.json.tmp";

export type OfflineState =
  /** The server is preparing the file (or has it queued). */
  | "preparing"
  /** The file is coming down to this device. */
  | "downloading"
  /** The whole file is here and matched its expected size. */
  | "ready"
  /** It stopped for good; `error` says why. */
  | "failed";

export interface OfflineSubtitle {
  file: string;
  language?: string;
  label: string;
  forced: boolean;
}

export interface OfflineEntry {
  /** The server's download id; also the directory name. */
  id: string;
  /** The profile that downloaded it: another profile's list leaves it out. */
  profileId: string;
  /** Movie or series content id, as the download was created with. */
  contentId: string;
  episodeId?: string;
  /** The id progress is recorded against (the episode's, or the movie's). */
  mediaItemId: string;
  title: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  year?: number;
  quality: string;
  revision: number;
  state: OfflineState;
  /** Bytes of the file now on this device. */
  received: number;
  /** The file's full size, once the server knows it. */
  size: number;
  /** Encode progress while the server prepares it (0..1), when reported. */
  preparing?: { progress?: number; queuePosition?: number; remainingSeconds?: number };
  error?: string;
  manifest?: DownloadManifest;
  poster?: boolean;
  subtitles: OfflineSubtitle[];
  /** Where watching stopped, in seconds. */
  position?: number;
  /** When `position` changed; ISO time. */
  positionAt?: string;
  /** Whether the server has heard about `position` yet. */
  positionSent?: boolean;
  /** False while the server hasn't heard that the copy is complete. */
  completionSent?: boolean;
  /**
   * The file's ETag (or Last-Modified) when its first bytes came, sent as
   * If-Range on resuming: a file the server prepared again comes back whole.
   */
  validator?: string;
  createdAt: string;
}

/**
 * Whether this browser can keep downloads: OPFS and workers. (The sync access
 * handle the worker writes with exists only in workers, so the page can't
 * look for it; every browser with OPFS on the page has it there.)
 */
export function offlineDownloadsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof Worker !== "undefined"
  );
}

/**
 * The profile whose downloads this device shows: the one last chosen here.
 * With none remembered (signed out, or "ask who is watching") nothing is
 * shown, so one profile never sees another's downloads.
 */
export function rememberedProfileId(): string | null {
  return storage.get(storage.KEYS.PROFILE_ID) || null;
}

// ---------------------------------------------------------------------------
// Change notifications: the engine writes, screens re-read.
// ---------------------------------------------------------------------------

const listeners = new Set<() => void>();
let version = 0;

export function subscribeOfflineDownloads(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function offlineDownloadsVersion(): number {
  return version;
}

export function notifyOfflineDownloads() {
  version += 1;
  for (const listener of listeners) listener();
}

// ---------------------------------------------------------------------------
// Writes, through the worker.
// ---------------------------------------------------------------------------

let worker: Worker | null = null;
let nextRequest = 1;
const pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();

export class OfflineQuotaError extends Error {
  constructor() {
    super("quota");
    this.name = "OfflineQuotaError";
  }
}

function writer(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./opfs.worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener(
    "message",
    (event: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
      const request = pending.get(event.data.id);
      if (!request) return;
      pending.delete(event.data.id);
      if (event.data.ok) request.resolve();
      else if (event.data.error === "quota") request.reject(new OfflineQuotaError());
      else request.reject(new Error(event.data.error ?? "write failed"));
    },
  );
  return worker;
}

function send(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<void> {
  const id = nextRequest++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    writer().postMessage({ ...message, id }, transfer);
  });
}

/**
 * Downloads removed from this device while the app runs. No later write
 * (one that was already on its way, or the end of an aborted fetch) may
 * bring their directory back.
 */
const forgotten = new Set<string>();

export function isForgotten(id: string): boolean {
  return forgotten.has(id);
}

/** A download id the server handed out again: it may be written once more. */
export function reviveEntry(id: string) {
  forgotten.delete(id);
}

// Writes into a download's directory never create it (only its first save
// does), so a write that lands after the directory is removed fails instead
// of bringing it back empty.
export function writeRange(id: string, name: string, offset: number, bytes: ArrayBuffer) {
  if (forgotten.has(id)) return Promise.resolve();
  return send({ op: "write", path: [ROOT, id, name], offset, bytes }, [bytes]);
}

export function writeFile(id: string, name: string, bytes: ArrayBuffer) {
  if (forgotten.has(id)) return Promise.resolve();
  return send({ op: "replace", path: [ROOT, id, name], bytes }, [bytes]);
}

export function truncateFile(id: string, name: string, size: number) {
  if (forgotten.has(id)) return Promise.resolve();
  return send({ op: "truncate", path: [ROOT, id, name], size });
}

function removeEntryFiles(id: string) {
  return send({ op: "remove", path: [ROOT, id] });
}

/** Removes a download's files; nothing written for it later is kept. */
export async function forgetEntry(id: string): Promise<void> {
  forgotten.add(id);
  // After the entry writes already sent, so none of them lands after.
  await entryWrites.get(id)?.catch(() => undefined);
  await removeEntryFiles(id);
}

// Entry writes for one download are chained, so a slow write can't land
// after a newer one.
const entryWrites = new Map<string, Promise<void>>();

/** `first`: the download's first save, which creates its directory. */
export function saveEntry(entry: OfflineEntry, first = false): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(entry)).buffer as ArrayBuffer;
  const previous = entryWrites.get(entry.id) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(() =>
      forgotten.has(entry.id)
        ? undefined
        : send({ op: "replaceSafe", path: [ROOT, entry.id, ENTRY], bytes, dirs: first }, [bytes]),
    );
  entryWrites.set(entry.id, next);
  return next.then(notifyOfflineDownloads);
}

// ---------------------------------------------------------------------------
// Reads, on the page.
// ---------------------------------------------------------------------------

async function rootDir(create = false): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(ROOT, { create });
  } catch {
    return null;
  }
}

/** A stored file, disk-backed, or null when it is not there. */
export async function readFile(id: string, name: string): Promise<File | null> {
  try {
    const dir = await (await rootDir())?.getDirectoryHandle(id);
    if (!dir) return null;
    return await (await dir.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

async function parseEntry(file: File | null): Promise<OfflineEntry | null> {
  if (!file) return null;
  try {
    return JSON.parse(await file.text()) as OfflineEntry;
  } catch {
    return null;
  }
}

export async function readEntry(id: string): Promise<OfflineEntry | null> {
  return (
    (await parseEntry(await readFile(id, ENTRY))) ??
    (await parseEntry(await readFile(id, ENTRY_COPY)))
  );
}

/** Every download on this device, newest first. */
export async function listEntries(): Promise<OfflineEntry[]> {
  const root = await rootDir();
  if (!root) return [];
  const entries: OfflineEntry[] = [];
  // FileSystemDirectoryHandle is async-iterable; TypeScript's DOM lib lags.
  for await (const [name, handle] of root as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== "directory") continue;
    const entry = await readEntry(name);
    if (entry) entries.push(entry);
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Whether this profile has anything downloaded on this device. */
export async function hasOfflineEntries(profileId: string | null): Promise<boolean> {
  if (!profileId || !offlineDownloadsSupported()) return false;
  return (await listEntries()).some((entry) => entry.profileId === profileId);
}
