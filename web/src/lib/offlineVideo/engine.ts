/**
 * Downloads movies and episodes into this browser for watching offline,
 * following the managed-download flow in docs/downloads-api.md §9: register
 * the title, wait while the server prepares it, keep its manifest, artwork and
 * text subtitles, fetch the file in ranges (resuming where it stopped), and
 * report it complete. A browser downloads only while the app is open, so the
 * engine runs whenever the app starts, comes back to the foreground or gets
 * its connection back, and stops when it has nothing left to do.
 */
import {
  captureProfileRequestContext,
  fetchWithSession,
  isCapturedProfileAuthorityActive,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { decodeV2Response, v2, V2_CLIENT_HEADERS, V2ProblemError } from "@/api/v2/request";
import type { components } from "@/api/v2/schema";
import type { DownloadQuality } from "@/hooks/queries/downloads";
import { offlineDownloadCaps } from "./caps";
import { keepAppOffline } from "./offlineShell";
import {
  forgetEntry,
  isForgotten,
  listEntries,
  notifyOfflineDownloads,
  OfflineQuotaError,
  readEntry,
  readFile,
  rememberedProfileId,
  reviveEntry,
  saveEntry,
  truncateFile,
  writeFile,
  writeRange,
  type OfflineEntry,
} from "./store";
import { isOfflineTextSubtitle } from "./subtitles";

type DownloadEntry = components["schemas"]["DownloadEntry"];

/** How much of the file is gathered before it is written out. */
const WRITE_PIECE = 4 * 1024 * 1024;
/** How often the stored byte count is brought up to date while downloading. */
const SAVE_EVERY = 32 * 1024 * 1024;
/** How long to wait between looks at a title the server is still preparing. */
const PREPARING_POLL_MS = 15_000;

export interface OfflineDownloadRequest {
  contentId: string;
  episodeId?: string;
  mediaFileId?: number;
  quality: DownloadQuality;
  title: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  year?: number;
}

function profileContext(): ProfileRequestContextSnapshot {
  const context = captureProfileRequestContext();
  if (!context) throw new StaleApiRequestContextError();
  return context;
}

function sessionHeaders(context: ProfileRequestContextSnapshot): Record<string, string> {
  return {
    ...V2_CLIENT_HEADERS,
    Authorization: `Bearer ${context.accessToken}`,
    "X-Profile-Id": context.profileId,
    "X-Profile-Token": context.profileToken ?? "",
  };
}

function entryState(row: DownloadEntry): OfflineEntry["state"] {
  if (row.status === "preparing") return "preparing";
  if (row.status === "failed" || row.status === "revoked") return "failed";
  return "downloading";
}

/**
 * The copy started over: the server prepared its file again (a remux or
 * transcode may differ in bytes and size), so the bytes, manifest and
 * validator kept for the old one no longer apply.
 */
async function restarted(entry: OfflineEntry, row?: DownloadEntry): Promise<OfflineEntry> {
  await truncateFile(entry.id, "media", 0);
  return {
    ...entry,
    revision: row?.revision ?? entry.revision,
    received: 0,
    size: row?.file_size ?? 0,
    manifest: undefined,
    validator: undefined,
  };
}

// ---------------------------------------------------------------------------
// Starting and removing a download
// ---------------------------------------------------------------------------

/** The server's entry for a title on this device, when it has one. */
async function findServerEntry(
  context: ProfileRequestContextSnapshot,
  contentId: string,
  episodeId: string | undefined,
): Promise<DownloadEntry | undefined> {
  let cursor: string | undefined;
  for (;;) {
    const page = await v2("GET /api/v2/downloads", {
      query: { limit: 100, ...(cursor ? { cursor } : {}) },
      profileContext: context,
    });
    const match = page.items.find(
      (row) => row.content_id === contentId && (row.episode_id ?? undefined) === episodeId,
    );
    if (match) return match;
    if (!page.page?.has_more || !page.page.next_cursor) return undefined;
    cursor = page.page.next_cursor;
  }
}

/** Registers a title with the server and starts bringing it to this device. */
export async function startOfflineDownload(request: OfflineDownloadRequest): Promise<OfflineEntry> {
  const context = profileContext();
  const mediaItemId = request.episodeId ?? request.contentId;
  const local = (await listEntries()).find(
    (entry) => entry.profileId === context.profileId && entry.mediaItemId === mediaItemId,
  );
  if (local && local.state !== "failed") return local;
  if (local) await forgetLocally(local.id);
  // A deletion still queued goes first: it may name the entry the server is
  // about to hand out again.
  await sendDeletions(context).catch(() => undefined);

  // Ask the browser not to clear what is stored here when space runs low.
  void navigator.storage.persist?.().catch(() => false);
  const body = {
    content_id: request.contentId,
    ...(request.episodeId ? { episode_id: request.episodeId } : {}),
    ...(request.mediaFileId ? { media_file_id: String(request.mediaFileId) } : {}),
    quality: request.quality,
    caps: await offlineDownloadCaps(),
  };
  let created;
  try {
    created = await v2("POST /api/v2/downloads", {
      body: { ...body, expected_revision: 0 },
      profileContext: context,
    });
  } catch (error) {
    // This device already has an entry on the server (its local copy was
    // cleared): replace that one.
    if (!(error instanceof V2ProblemError) || error.status !== 409) throw error;
    const existing = await findServerEntry(context, request.contentId, request.episodeId);
    if (!existing) throw error;
    created = await v2("POST /api/v2/downloads", {
      body: { ...body, expected_revision: existing.revision, expected_download_id: existing.id },
      profileContext: context,
    });
  }
  if (!isCapturedProfileAuthorityActive(context)) throw new StaleApiRequestContextError();
  const row = created.items[0];
  if (!row) throw new Error(created.skipped[0]?.reason ?? "not downloadable");
  // The same id as a download removed earlier: a deletion still queued for it
  // would remove this one, and the files may be written again.
  setPendingDeletions(pendingDeletions().filter((deletion) => deletion.id !== row.id));
  reviveEntry(row.id);

  const entry: OfflineEntry = {
    id: row.id,
    profileId: context.profileId,
    contentId: request.contentId,
    episodeId: request.episodeId,
    mediaItemId,
    title: request.title,
    seriesTitle: request.seriesTitle,
    seasonNumber: request.seasonNumber,
    episodeNumber: request.episodeNumber,
    year: request.year,
    quality: request.quality,
    revision: row.revision,
    state: entryState(row),
    received: 0,
    size: row.file_size,
    subtitles: [],
    createdAt: new Date().toISOString(),
  };
  await saveEntry(entry, true);
  void keepAppOffline().catch(() => undefined);
  // The first download of a session also starts the engine's listeners, so
  // it goes on after the app comes back to the foreground.
  startOfflineDownloadEngine();
  kickOfflineDownloads();
  return entry;
}

const DELETIONS_KEY = "silo-offline-deletions";

function pendingDeletions(): { id: string; profileId: string }[] {
  try {
    const list = JSON.parse(localStorage.getItem(DELETIONS_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function setPendingDeletions(list: { id: string; profileId: string }[]) {
  if (list.length === 0) localStorage.removeItem(DELETIONS_KEY);
  else localStorage.setItem(DELETIONS_KEY, JSON.stringify(list));
}

async function forgetLocally(id: string) {
  const removal = forgetEntry(id);
  if (active?.id === id) active.controller.abort();
  await removal;
}

/**
 * Removes a download from this device and from the server's list. Offline, the
 * server hears about it the next time the app is online.
 */
export async function deleteOfflineDownload(entry: OfflineEntry): Promise<void> {
  if (entry.profileId !== rememberedProfileId()) return;
  await forgetLocally(entry.id);
  setPendingDeletions([...pendingDeletions(), { id: entry.id, profileId: entry.profileId }]);
  notifyOfflineDownloads();
  kickOfflineDownloads();
}

async function sendDeletions(context: ProfileRequestContextSnapshot) {
  const left: { id: string; profileId: string }[] = [];
  for (const deletion of pendingDeletions()) {
    if (deletion.profileId !== context.profileId) {
      left.push(deletion);
      continue;
    }
    try {
      await v2("DELETE /api/v2/downloads/{id}", {
        path: { id: deletion.id },
        profileContext: context,
      });
    } catch (error) {
      // Already gone on the server is as good as deleted.
      if (!(error instanceof V2ProblemError) || error.status !== 404) left.push(deletion);
    }
  }
  setPendingDeletions(left);
}

// ---------------------------------------------------------------------------
// Watch position
// ---------------------------------------------------------------------------

/** Records where watching stopped; the server hears about it when online. */
export async function saveOfflinePosition(id: string, seconds: number): Promise<void> {
  const entry = await readEntry(id);
  if (!entry) return;
  await saveEntry({
    ...entry,
    position: Math.max(0, seconds),
    positionAt: new Date().toISOString(),
    positionSent: false,
  });
}

async function sendPositions(context: ProfileRequestContextSnapshot, entries: OfflineEntry[]) {
  const unsent = entries.filter(
    (entry) => entry.positionSent === false && entry.position !== undefined && entry.positionAt,
  );
  if (unsent.length === 0) return;
  const result = await v2("POST /api/v2/sync/progress", {
    body: {
      items: unsent.map((entry) => ({
        media_item_id: entry.mediaItemId,
        position_ms: Math.round((entry.position ?? 0) * 1000),
        duration_ms: Math.round((entry.manifest?.duration_seconds ?? 0) * 1000),
        updated_at: entry.positionAt!,
      })),
    },
    profileContext: context,
  });
  // Each result carries its request index; a failed item stays unsent (§7.1).
  const accepted = new Set(
    (result.items ?? []).filter((item) => item.status === "success").map((item) => item.index),
  );
  for (const [index, entry] of unsent.entries()) {
    if (!accepted.has(index)) continue;
    const current = await readEntry(entry.id);
    // A newer position recorded meanwhile stays unsent.
    if (current && current.positionAt === entry.positionAt) {
      await saveEntry({ ...current, positionSent: true });
    }
  }
}

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

let running = false;
let runAgain = false;
let active: { id: string; controller: AbortController } | null = null;
let wake: (() => void) | null = null;

/** Starts (or nudges) the engine; it stops by itself when nothing is left. */
export function kickOfflineDownloads() {
  wake?.();
  if (running) {
    runAgain = true;
    return;
  }
  running = true;
  void run()
    .catch(() => undefined)
    .finally(() => {
      running = false;
      if (runAgain) {
        runAgain = false;
        kickOfflineDownloads();
      }
    });
}

/** Not before this time (ms) may the server be asked again, when it said so. */
let retryAt = 0;

function backOff(error: unknown) {
  if (error instanceof V2ProblemError && error.retryAfterSeconds) {
    retryAt = Math.max(retryAt, Date.now() + error.retryAfterSeconds * 1000);
  }
}

/** How long a pass with nothing to show waits before the next. */
function idleWait(): number {
  return Math.max(PREPARING_POLL_MS, retryAt - Date.now());
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      wake = null;
      resolve();
    }
    wake = done;
  });
}

/** Reports finished copies whose "completed" report didn't reach the server. */
async function sendCompletions(context: ProfileRequestContextSnapshot, entries: OfflineEntry[]) {
  for (const entry of entries) {
    if (entry.state !== "ready" || entry.completionSent !== false) continue;
    let sent = true;
    try {
      await report(context, entry, "completed");
    } catch (error) {
      // Gone or replaced on the server: nothing left to report.
      sent = error instanceof V2ProblemError && (error.status === 404 || error.status === 409);
    }
    if (!sent) continue;
    const current = await readEntry(entry.id);
    if (current) await saveEntry({ ...current, completionSent: true });
  }
}

async function serverRows(context: ProfileRequestContextSnapshot) {
  const rows = new Map<string, DownloadEntry>();
  let cursor: string | undefined;
  for (;;) {
    const page = await v2("GET /api/v2/downloads", {
      query: { limit: 100, ...(cursor ? { cursor } : {}) },
      profileContext: context,
    });
    for (const row of page.items) rows.set(row.id, row);
    if (!page.page?.has_more || !page.page.next_cursor) return rows;
    cursor = page.page.next_cursor;
  }
}

/**
 * One engine per browser: with two tabs open, the first one downloads and the
 * other leaves the files alone (their writes would collide). The other tab
 * takes over the next time it is woken after the first one is closed.
 */
async function run() {
  if (!navigator.locks) return runPasses();
  await navigator.locks.request(ENGINE_LOCK, { ifAvailable: true }, async (lock) => {
    if (lock) await runPasses();
  });
}

const ENGINE_LOCK = "silo-offline-downloads";

async function runPasses() {
  while (navigator.onLine && document.visibilityState !== "hidden") {
    try {
      if (!(await runPass())) return;
    } catch (error) {
      // A failed request or write (a brief server error, a dropped
      // connection): wait, then try again.
      backOff(error);
      await pause(idleWait());
    }
  }
}

/** One look at everything; false when nothing is left to do. */
async function runPass(): Promise<boolean> {
  const context = captureProfileRequestContext();
  if (!context) return false;
  const entries = (await listEntries()).filter((entry) => entry.profileId === context.profileId);
  await sendDeletions(context).catch(() => undefined);
  await sendPositions(context, entries).catch(() => undefined);
  await sendCompletions(context, entries).catch(() => undefined);
  const open = entries.filter(
    (entry) => entry.state === "preparing" || entry.state === "downloading",
  );
  if (open.length === 0) return false;

  const rows = await serverRows(context);
  let fetched = false;
  for (const listed of open) {
    if (!isCapturedProfileAuthorityActive(context)) return false;
    // Read again: the list is from the start of the pass, and a title may
    // have been deleted (or changed) while another one downloaded.
    const stored = isForgotten(listed.id) ? null : await readEntry(listed.id);
    if (!stored || (stored.state !== "preparing" && stored.state !== "downloading")) continue;
    let entry = stored;
    const row = rows.get(entry.id);
    if (!row || row.status === "failed" || row.status === "revoked") {
      await saveEntry({ ...entry, state: "failed", error: row?.status ?? "gone" });
      continue;
    }
    if (row.revision !== entry.revision) {
      // The server replaced the file: start this copy again.
      await saveEntry(await restarted(entry, row));
      fetched = true;
      continue;
    }
    if (row.status === "preparing") {
      // Back to preparing after bytes came: the file is made again and may
      // differ, so the copy starts over once it is ready.
      if (entry.manifest || entry.received > 0) entry = await restarted(entry, row);
      await saveEntry({
        ...entry,
        state: "preparing",
        // The manifest's exact size is kept; the row's is an estimate.
        size: entry.manifest ? entry.size : row.file_size || entry.size,
        preparing: {
          progress: row.preparation?.progress,
          queuePosition: row.preparation?.queue_position,
          remainingSeconds: row.preparation?.remaining_seconds,
        },
      });
      continue;
    }
    const before = entry.received;
    const after = await fetchTitle(
      context,
      { ...entry, state: "downloading", preparing: undefined },
      row,
    );
    // A try that brought nothing (a failing server, a dropped connection, a
    // file the server must prepare again) waits like a preparing title
    // instead of asking again at once.
    if (after.received > before || after.state === "ready" || after.state === "failed") {
      fetched = true;
    }
  }
  if (!fetched) await pause(idleWait());
  return true;
}

async function fetchBytes(
  context: ProfileRequestContextSnapshot,
  url: string,
  signal: AbortSignal,
  range?: string,
  ifRange?: string,
): Promise<Response> {
  const { res } = await fetchWithSession(
    url,
    {
      method: "GET",
      signal,
      headers: {
        ...sessionHeaders(context),
        ...(range ? { Range: range } : {}),
        ...(range && ifRange ? { "If-Range": ifRange } : {}),
      },
    },
    context,
  );
  return res;
}

/** Keeps one small file (artwork, a subtitle); a failed try is tried once more. */
async function keepAsset(
  context: ProfileRequestContextSnapshot,
  entry: OfflineEntry,
  url: string,
  name: string,
  signal: AbortSignal,
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchBytes(context, url, signal);
      if (!res.ok) return false;
      await writeFile(entry.id, name, await res.arrayBuffer());
      return true;
    } catch (error) {
      if (signal.aborted || attempt === 1) throw error;
    }
  }
  return false;
}

/** Manifest, artwork and subtitles: small, fetched once before the file. */
async function fetchExtras(
  context: ProfileRequestContextSnapshot,
  entry: OfflineEntry,
  signal: AbortSignal,
): Promise<OfflineEntry> {
  const manifest = await v2("GET /api/v2/downloads/{id}/manifest", {
    path: { id: entry.id },
    profileContext: context,
    signal,
  });
  const art = entry.episodeId
    ? (manifest.artwork_urls.poster ?? manifest.artwork_urls.series_poster)
    : manifest.artwork_urls.poster;
  // A failed fetch (a reload, a dropped connection) throws, so the manifest
  // isn't stored and this runs again; a missing asset just stays missing.
  const poster = art ? await keepAsset(context, entry, art, "poster", signal) : false;
  const subtitles: OfflineEntry["subtitles"] = [];
  for (const [index, subtitle] of manifest.subtitles.entries()) {
    if (!isOfflineTextSubtitle(subtitle.format)) continue;
    const file = `sub-${index}`;
    if (await keepAsset(context, entry, subtitle.fetch_url, file, signal)) {
      subtitles.push({
        file,
        language: subtitle.language || undefined,
        label: subtitle.title || subtitle.language || String(subtitles.length + 1),
        forced: subtitle.forced,
      });
    }
  }
  const next: OfflineEntry = {
    ...entry,
    manifest,
    poster,
    subtitles,
    size: manifest.integrity.expected_bytes || manifest.file_size || entry.size,
    title: entry.title || manifest.title,
    seriesTitle: entry.seriesTitle ?? manifest.series_title,
    seasonNumber: entry.seasonNumber ?? manifest.season_number,
    episodeNumber: entry.episodeNumber ?? manifest.episode_number,
    year: entry.year ?? manifest.year,
  };
  await saveEntry(next);
  return next;
}

async function report(
  context: ProfileRequestContextSnapshot,
  entry: OfflineEntry,
  status: "downloading" | "completed",
) {
  await v2("PATCH /api/v2/downloads/{id}", {
    path: { id: entry.id },
    body: { status, updated_at: new Date().toISOString(), revision: entry.revision },
    profileContext: context,
  });
}

async function fetchTitle(
  context: ProfileRequestContextSnapshot,
  start: OfflineEntry,
  row: DownloadEntry,
): Promise<OfflineEntry> {
  const controller = new AbortController();
  active = { id: start.id, controller };
  const stop = () => controller.abort();
  window.addEventListener("offline", stop);
  let entry = start;
  try {
    if (!entry.manifest) entry = await fetchExtras(context, entry, controller.signal);
    if (entry.received === 0 && row.status === "ready") {
      await report(context, entry, "downloading").catch(() => undefined);
    }
    entry = await fetchFile(context, entry, controller.signal);
    if (entry.size > 0 && entry.received === entry.size) {
      // The server may have lost and requeued the file meanwhile; a device
      // holding every byte still reports it complete (§4.3).
      const sent = await report(context, entry, "completed").then(
        () => true,
        () => false,
      );
      entry = { ...entry, state: "ready", error: undefined, completionSent: sent };
      await saveEntry(entry);
    }
    return entry;
  } catch (error) {
    if (controller.signal.aborted) return entry;
    let next = entry;
    if (error instanceof OfflineQuotaError) {
      await truncateFile(entry.id, "media", 0).catch(() => undefined);
      next = { ...entry, state: "failed", received: 0, error: "space" };
    } else if (error instanceof V2ProblemError && error.problemType === "prepared_file_expired") {
      next = await prepareAgain(context, entry);
    } else if (error instanceof V2ProblemError && (error.status === 404 || error.status === 409)) {
      next = { ...entry, state: "failed", error: error.problemType };
    } else {
      // Anything else (a dropped connection, a busy server): tried again later.
      return entry;
    }
    await saveEntry(next);
    return next;
  } finally {
    window.removeEventListener("offline", stop);
    if (active?.controller === controller) active = null;
  }
}

/**
 * The server cleaned up the file before this copy was complete: asks for it
 * again (§4.12). Only a request that worked moves the copy on; one the server
 * refused for now (at the download cap) waits as long as it says.
 */
async function prepareAgain(
  context: ProfileRequestContextSnapshot,
  entry: OfflineEntry,
): Promise<OfflineEntry> {
  let row: DownloadEntry;
  try {
    row = await v2("POST /api/v2/downloads/{id}/prepare", {
      path: { id: entry.id },
      profileContext: context,
    });
  } catch (error) {
    if (!(error instanceof V2ProblemError)) return entry;
    // Revoked, failed or gone, or transcoding now off: this copy can't go on.
    if (error.status === 404 || error.status === 409 || error.status === 501) {
      return { ...entry, state: "failed", error: error.problemType };
    }
    backOff(error);
    return entry;
  }
  return { ...(await restarted(entry, row)), state: entryState(row) };
}

/** Brings the rest of the file down, from where the copy stops. */
async function fetchFile(
  context: ProfileRequestContextSnapshot,
  start: OfflineEntry,
  signal: AbortSignal,
): Promise<OfflineEntry> {
  let entry = start;
  if (entry.received > 0) {
    // A crash can leave the stored count ahead of the file: resume from the
    // bytes that are really there.
    const media = await readFile(entry.id, "media");
    const have = media?.size ?? 0;
    if (have < entry.received) entry = { ...entry, received: have };
  }
  if (entry.size > 0 && entry.received >= entry.size) return entry;
  const resuming = entry.received > 0;
  const res = await fetchBytes(
    context,
    `/api/v2/downloads/${encodeURIComponent(entry.id)}/file`,
    signal,
    resuming ? `bytes=${entry.received}-` : undefined,
    resuming ? entry.validator : undefined,
  );
  if (res.status === 416) {
    // The file is no longer the one these bytes came from (it is shorter).
    await res.body?.cancel().catch(() => undefined);
    const next = await restarted(entry);
    await saveEntry(next);
    return next;
  }
  if (res.status !== 200 && res.status !== 206) {
    await decodeV2Response("GET /api/v2/downloads/{id}/file", res);
    throw new Error(`file response ${res.status}`);
  }
  let offset = 0;
  if (res.status === 206) {
    const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(res.headers.get("Content-Range") ?? "");
    const start = range ? Number(range[1]) : NaN;
    const whole = range && range[2] !== "*" ? Number(range[2]) : NaN;
    if (
      start !== entry.received ||
      (Number.isFinite(whole) && entry.size > 0 && whole !== entry.size)
    ) {
      // Not the rest of the file these bytes came from: start over.
      await res.body?.cancel().catch(() => undefined);
      const next = await restarted(entry);
      await saveEntry(next);
      return next;
    }
    offset = start;
  } else {
    // A whole-file answer (to a fresh request, or a range whose If-Range no
    // longer matched) starts the copy over, at its own size.
    if (entry.received > 0) await truncateFile(entry.id, "media", 0);
    const total = Number(res.headers.get("Content-Length"));
    entry = {
      ...entry,
      received: 0,
      ...(Number.isFinite(total) && total > 0 ? { size: total } : {}),
      validator: res.headers.get("ETag") ?? res.headers.get("Last-Modified") ?? undefined,
    };
  }
  const reader = res.body!.getReader();
  let piece: Uint8Array[] = [];
  let pieceBytes = 0;
  let savedAt = offset;
  const flush = async () => {
    if (pieceBytes === 0) return;
    const bytes = new Uint8Array(pieceBytes);
    let at = 0;
    for (const part of piece) {
      bytes.set(part, at);
      at += part.byteLength;
    }
    piece = [];
    pieceBytes = 0;
    // The buffer moves to the worker: its length must be read first.
    const length = bytes.byteLength;
    await writeRange(entry.id, "media", offset, bytes.buffer);
    offset += length;
    entry = { ...entry, received: offset };
    if (offset - savedAt >= SAVE_EVERY) {
      savedAt = offset;
      await saveEntry(entry);
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      piece.push(value);
      pieceBytes += value.byteLength;
      if (pieceBytes >= WRITE_PIECE) await flush();
    }
    await flush();
  } finally {
    // Keep what arrived, so the next try resumes after it.
    await saveEntry(entry).catch(() => undefined);
  }
  return entry;
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

let started = false;

/** Called once by the app: resume downloads now and whenever it can go on. */
export function startOfflineDownloadEngine() {
  if (started) return;
  started = true;
  window.addEventListener("online", kickOfflineDownloads);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") kickOfflineDownloads();
  });
  kickOfflineDownloads();
}
