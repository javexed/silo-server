import { useSyncExternalStore } from "react";

import { v2 } from "@/api/v2/request";
import { musicTrackFromV2, type MusicTrack } from "@/lib/music/tracks";
import type { MusicRadioSeed } from "@/pages/music/player/musicQueue";
import { storage } from "@/utils/storage";

/** How many tracks a radio starts with, and how many each extension adds. */
export const RADIO_BATCH = 25;
/** A skip this early in a track says the listener did not want it. */
export const EARLY_SKIP_SECONDS = 30;
/** The server reads at most this many excluded tracks; the newest matter most. */
const MAX_EXCLUDED = 2000;
const MAX_SKIPPED = 200;

export interface MusicRadioRequest {
  seed: MusicRadioSeed;
  libraryId?: number;
  /** Everything queued, in play order. */
  queued: readonly string[];
  /** Tracks skipped early in this session. */
  skipped: readonly string[];
  limit?: number;
  signal?: AbortSignal;
}

function seedBody(seed: MusicRadioRequest["seed"]) {
  switch (seed.kind) {
    case "track":
      return { track_ids: [seed.trackId] };
    case "tracks":
      return { track_ids: seed.trackIds };
    case "album":
      return { album_id: seed.albumId };
    case "artist":
      return { artist_id: seed.artistId };
    case "genre":
      return { genre: seed.genre };
  }
}

/** Asks the server for the tracks that follow a seed. */
export async function fetchMusicRadio(request: MusicRadioRequest): Promise<MusicTrack[]> {
  const page = await v2("POST /api/v2/catalog/music-radio", {
    body: {
      seed: seedBody(request.seed),
      library_id: request.libraryId ? String(request.libraryId) : undefined,
      exclude_track_ids: request.queued.slice(-MAX_EXCLUDED),
      skipped_track_ids: request.skipped.slice(-MAX_SKIPPED),
      // The run of one artist is counted across the join.
      after_track_ids: request.queued.slice(-2),
      limit: request.limit ?? RADIO_BATCH,
    },
    signal: request.signal,
  });
  return page.items.map(musicTrackFromV2).filter((track) => track.fileId > 0);
}

// Autoplay is on unless a profile switched it off. It is kept in this
// browser, per profile: a preference of how this player behaves, with no
// server setting behind it.
const listeners = new Set<() => void>();

function profilesWithAutoplayOff(): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.get(storage.KEYS.MUSIC_AUTOPLAY_OFF) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function isMusicAutoplayOn(profileId: string | null): boolean {
  return !profilesWithAutoplayOff().includes(profileId ?? "");
}

export function setMusicAutoplay(profileId: string | null, on: boolean): void {
  const id = profileId ?? "";
  const off = profilesWithAutoplayOff().filter((entry) => entry !== id);
  if (!on) off.push(id);
  storage.set(storage.KEYS.MUSIC_AUTOPLAY_OFF, JSON.stringify(off));
  for (const listener of listeners) listener();
}

/** Whether autoplay is on for the profile, following changes made anywhere in the app. */
export function useMusicAutoplay(profileId: string | null): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isMusicAutoplayOn(profileId),
  );
}
