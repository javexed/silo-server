import { readQueueSource, readRadioSeed } from "@/lib/music/screenCommand";
import type { MusicTrack } from "@/lib/music/tracks";
import { storage } from "@/utils/storage";
import type { MusicQueueSnapshot, MusicQueueState } from "./musicQueue";

// The queue is kept in this browser, per profile, so that a reload or a
// restart of the app finds it again. Nothing of it is on the server.

const VERSION = 1;
/** A longer queue is kept as this many tracks around the one playing. */
export const MAX_KEPT_TRACKS = 500;
/** Tracks kept before the one playing when a queue is cut to size. */
const KEPT_BEFORE = 50;
/** Queues are kept for the profiles that last listened here. */
const MAX_KEPT_PROFILES = 4;

interface KeptQueue extends MusicQueueSnapshot {
  savedAt: number;
}

interface KeptQueues {
  v: number;
  profiles: Record<string, KeptQueue>;
}

interface KeptPosition {
  profileId: string;
  trackId: string;
  seconds: number;
}

function readQueues(): KeptQueues {
  try {
    const parsed = JSON.parse(storage.get(storage.KEYS.MUSIC_QUEUE) ?? "null") as KeptQueues | null;
    if (parsed && parsed.v === VERSION && typeof parsed.profiles === "object") return parsed;
  } catch {
    // Unreadable: start over.
  }
  return { v: VERSION, profiles: {} };
}

function writeQueues(queues: KeptQueues): void {
  storage.set(storage.KEYS.MUSIC_QUEUE, JSON.stringify(queues));
}

/** The track without what does not last: a cover's URL is signed for hours. */
function keptTrack(track: MusicTrack): MusicTrack {
  const { posterUrl: _posterUrl, ...rest } = track;
  return rest;
}

/**
 * What is kept of a queue: all of it, or for a long queue the tracks around
 * the one playing, in play order.
 */
export function snapshotMusicQueue(state: MusicQueueState): MusicQueueSnapshot {
  const { source, radio, repeat } = state;
  if (state.tracks.length <= MAX_KEPT_TRACKS) {
    return {
      tracks: state.tracks.map(keptTrack),
      order: state.order,
      position: state.position,
      shuffle: state.shuffle,
      repeat,
      source,
      radio,
    };
  }
  const start = Math.max(
    0,
    Math.min(state.position - KEPT_BEFORE, state.order.length - MAX_KEPT_TRACKS),
  );
  const tracks = state.order
    .slice(start, start + MAX_KEPT_TRACKS)
    .map((index) => keptTrack(state.tracks[index]!));
  return {
    tracks,
    order: tracks.map((_, index) => index),
    position: state.position - start,
    // The cut is in play order, which is no longer a shuffle of anything.
    shuffle: false,
    repeat,
    source,
    radio,
  };
}

export function saveMusicQueue(profileId: string | null, state: MusicQueueState): void {
  const queues = readQueues();
  queues.profiles[profileId ?? ""] = { ...snapshotMusicQueue(state), savedAt: Date.now() };
  const kept = Object.entries(queues.profiles)
    .sort(([, a], [, b]) => b.savedAt - a.savedAt)
    .slice(0, MAX_KEPT_PROFILES);
  writeQueues({ v: VERSION, profiles: Object.fromEntries(kept) });
}

export function saveMusicPosition(
  profileId: string | null,
  trackId: string,
  seconds: number,
): void {
  const position: KeptPosition = { profileId: profileId ?? "", trackId, seconds };
  storage.set(storage.KEYS.MUSIC_QUEUE_POSITION, JSON.stringify(position));
}

export function clearMusicQueue(profileId: string | null): void {
  const queues = readQueues();
  if (!(String(profileId ?? "") in queues.profiles)) return;
  delete queues.profiles[profileId ?? ""];
  writeQueues(queues);
}

/**
 * Forgets every kept queue and place in a track, as on a sign-out: a queue
 * is kept by profile, and the next account to sign in here is not to find
 * another's.
 */
export function forgetMusicQueues(): void {
  storage.remove(storage.KEYS.MUSIC_QUEUE);
  storage.remove(storage.KEYS.MUSIC_QUEUE_POSITION);
}

function isSnapshot(value: KeptQueue | undefined): value is KeptQueue {
  return (
    !!value &&
    Array.isArray(value.tracks) &&
    Array.isArray(value.order) &&
    value.order.length === value.tracks.length &&
    value.order.every((index) => Number.isInteger(index) && value.tracks[index] !== undefined) &&
    value.tracks.every((track) => typeof track?.contentId === "string") &&
    value.order[value.position] !== undefined
  );
}

/** The profile's kept queue and how far into its track it stood; null without one. */
export function loadMusicQueue(
  profileId: string | null,
): { queue: MusicQueueSnapshot; seconds: number } | null {
  const kept = readQueues().profiles[profileId ?? ""];
  if (!isSnapshot(kept)) return null;
  const { savedAt: _savedAt, ...rest } = kept;
  // What is kept is read as anything else in the browser's storage is: a
  // source is shown as a link, so it must be a page of this app.
  const queue = { ...rest, source: readQueueSource(rest.source), radio: readRadioSeed(rest.radio) };
  let seconds = 0;
  try {
    const position = JSON.parse(
      storage.get(storage.KEYS.MUSIC_QUEUE_POSITION) ?? "null",
    ) as KeptPosition | null;
    const playing = queue.tracks[queue.order[queue.position]!]!;
    if (
      position &&
      position.profileId === (profileId ?? "") &&
      position.trackId === playing.contentId &&
      Number.isFinite(position.seconds)
    ) {
      seconds = Math.max(0, position.seconds);
    }
  } catch {
    // The queue comes back at the start of its track.
  }
  return { queue, seconds };
}

/**
 * A kept queue with its tracks as the server has them now (`current`, by id):
 * a track that is gone or has no file to play any more is left out. Null when
 * the track it stood on is one of those.
 */
export function refreshMusicQueue(
  queue: MusicQueueSnapshot,
  current: ReadonlyMap<string, MusicTrack>,
): MusicQueueSnapshot | null {
  const playing = queue.order[queue.position]!;
  const keep = queue.tracks.map((track) => {
    const now = current.get(track.contentId);
    return now && now.fileId > 0 ? { ...now, autoplay: track.autoplay } : null;
  });
  if (!keep[playing]) return null;
  // Indexes into the tracks that stay.
  const moved = new Map<number, number>();
  const tracks: MusicTrack[] = [];
  keep.forEach((track, index) => {
    if (!track) return;
    moved.set(index, tracks.length);
    tracks.push(track);
  });
  const order = queue.order.flatMap((index) => moved.get(index) ?? []);
  return { ...queue, tracks, order, position: order.indexOf(moved.get(playing)!) };
}
