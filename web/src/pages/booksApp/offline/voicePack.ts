import { useCallback, useEffect, useState } from "react";

import { v2, V2ProblemError } from "@/api/v2/request";
import {
  downloadKey,
  getVoicePack,
  keptVoiceClips,
  listVoicePacks,
  offlineStoreAvailable,
  removeVoicePack,
  saveVoiceClips,
  saveVoicePack,
  type VoicePack,
} from "@/lib/books/offlineStore";
import { booksProfileId } from "./downloads";

// A downloaded book's voice: the server says the book's sentences in the
// background (it takes hours), and the app collects the audio whenever it is
// open, so the book can be listened to with no connection.

const CHANGED = "silo-books-voice-packs";
/** Sentences collected a request. */
const PAGE = 40;
/** How often an open app looks for audio said since. */
const COLLECT_EVERY_MS = 30_000;

function changed() {
  window.dispatchEvent(new Event(CHANGED));
}

const isNotFound = (error: unknown) => error instanceof V2ProblemError && error.status === 404;

export type VoicePackStart = {
  contentId: string;
  fileId: number;
  voice: string;
  texts: string[];
};

/** Asks the server to say the book and keeps what is needed to collect it. */
export async function startVoicePack(start: VoicePackStart): Promise<void> {
  const { contentId, fileId, voice, texts } = start;
  const profileId = booksProfileId();
  if (!profileId) throw new Error("no profile");
  const status = await v2("POST /api/v2/ebooks/{content_id}/voice/prepare", {
    path: { content_id: contentId },
    body: { file_id: fileId, voice, texts },
  });
  await saveVoicePack({
    key: downloadKey(profileId, contentId),
    profileId,
    contentId,
    fileId,
    voice: status.voice,
    texts,
    state: status.state,
    said: status.done,
    kept: 0,
    next: 0,
    bytes: 0,
    startedAt: new Date().toISOString(),
  });
  changed();
  void collectVoicePacks();
}

/** Removes the book's voice from this device, and tells the server to let it go. */
export async function removeVoice(contentId: string): Promise<void> {
  const profileId = booksProfileId();
  if (!profileId) return;
  const pack = await getVoicePack(profileId, contentId).catch(() => undefined);
  if (pack) await forgetOnServer(pack);
  await removeVoicePack(profileId, contentId);
  changed();
}

async function forgetOnServer(pack: VoicePack) {
  if (!navigator.onLine) return;
  await v2("DELETE /api/v2/ebooks/{content_id}/voice/prepare", {
    path: { content_id: pack.contentId },
    query: { file_id: pack.fileId, voice: pack.voice },
  }).catch(() => undefined);
}

export const packComplete = (pack: VoicePack) => pack.kept >= pack.texts.length;

/** Collects one book's audio said since the last time. */
async function collect(start: VoicePack): Promise<void> {
  let pack = start;
  const query = { file_id: pack.fileId, voice: pack.voice };
  let status;
  try {
    status = await v2("GET /api/v2/ebooks/{content_id}/voice/prepare", {
      path: { content_id: pack.contentId },
      query,
    });
  } catch (error) {
    if (!isNotFound(error)) throw error;
    // Forgotten by the server (a week without being asked): asked again;
    // sentences it still has are not said again.
    status = await v2("POST /api/v2/ebooks/{content_id}/voice/prepare", {
      path: { content_id: pack.contentId },
      body: { file_id: pack.fileId, voice: pack.voice, texts: pack.texts },
    });
    pack = { ...pack, next: 0 };
  }
  pack = { ...pack, state: status.state, said: status.done };
  await saveVoicePack(pack);
  changed();

  let from = pack.next;
  for (;;) {
    const page = await v2("GET /api/v2/ebooks/{content_id}/voice/prepared", {
      path: { content_id: pack.contentId },
      query: { ...query, from, limit: PAGE },
    });
    const clips = page.clips.map((clip) => ({
      index: clip.index,
      voice: clip.voice,
      audio: new Blob([Uint8Array.from(atob(clip.audio), (c) => c.charCodeAt(0))], {
        type: clip.content_type,
      }),
      words: clip.words,
    }));
    const last = clips.at(-1)?.index;
    const next = page.next >= 0 ? page.next : last !== undefined ? last + 1 : from;
    pack = await saveVoiceClips({ ...pack, next }, clips);
    changed();
    if (page.next < 0) break;
    from = page.next;
  }

  if (status.state === "done" && !packComplete(pack)) {
    // Said but missed here (a sentence said again after the server lost
    // it): look again from the start, past the ones kept.
    const kept = await keptVoiceClips(pack.key);
    const missing = pack.texts.findIndex((_, index) => !kept.has(index));
    if (missing >= 0 && missing < pack.next) {
      await saveVoicePack({ ...pack, next: missing });
      return collect({ ...pack, next: missing });
    }
  }
  if (packComplete(pack)) await forgetOnServer(pack);
}

let collecting: Promise<void> | null = null;

/** Collects every book of this profile whose voice is not all here yet. */
export function collectVoicePacks(): Promise<void> {
  collecting ??= (async () => {
    try {
      const profileId = booksProfileId();
      if (!profileId || !offlineStoreAvailable() || !navigator.onLine) return;
      const packs = await listVoicePacks(profileId).catch(() => []);
      for (const pack of packs) {
        if (packComplete(pack)) continue;
        await collect(pack).catch(() => undefined);
      }
    } finally {
      collecting = null;
    }
  })();
  return collecting;
}

/** While the app is open and online, collects voice audio said since. */
export function useVoicePackCollector() {
  useEffect(() => {
    const run = () => {
      if (document.visibilityState === "visible") void collectVoicePacks();
    };
    run();
    const timer = window.setInterval(run, COLLECT_EVERY_MS);
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);
}

/** A book's voice on this device; undefined while looking, null when there is none. */
export function useVoicePack(contentId: string): VoicePack | null | undefined {
  const [pack, setPack] = useState<{ id: string; pack: VoicePack | null } | null>(null);
  const load = useCallback(() => {
    const profileId = booksProfileId();
    const lookup =
      profileId && offlineStoreAvailable()
        ? getVoicePack(profileId, contentId).catch(() => undefined)
        : Promise.resolve(undefined);
    void lookup.then((found) => setPack({ id: contentId, pack: found ?? null }));
  }, [contentId]);
  useEffect(() => {
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  return pack && pack.id === contentId ? pack.pack : undefined;
}
