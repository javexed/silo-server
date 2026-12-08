import { REMOTE_QUEUE_LIMIT, type MusicScreenQueue } from "@/lib/music/remote";
import type { MusicTrack } from "@/lib/music/tracks";
import type { MusicQueueState } from "@/pages/music/player/musicQueue";

/** Tracks kept before the one that starts when a queue is cut to the limit. */
const KEPT_BEFORE = 50;

/**
 * A queue as a command or a report can name it: all of it, or for a long one
 * the tracks around the one that starts.
 */
export function cutMusicRemoteQueue<T>(
  tracks: readonly T[],
  startIndex: number,
  limit = REMOTE_QUEUE_LIMIT,
): { tracks: T[]; startIndex: number; offset: number } {
  const start = Math.min(Math.max(0, startIndex), Math.max(0, tracks.length - 1));
  if (tracks.length <= limit) return { tracks: [...tracks], startIndex: start, offset: 0 };
  const from = Math.max(0, Math.min(start - KEPT_BEFORE, tracks.length - limit));
  return { tracks: tracks.slice(from, from + limit), startIndex: start - from, offset: from };
}

/**
 * What a screen reports of its queue: the tracks in play order, by id, and
 * where in its whole play order the first of them stands.
 */
export function musicScreenQueueOf(queue: MusicQueueState): Record<string, unknown> {
  const inOrder = queue.order.map((index) => queue.tracks[index]!);
  const cut = cutMusicRemoteQueue(inOrder, queue.position);
  return {
    ids: cut.tracks.map((track) => track.contentId),
    offset: cut.offset,
    position: cut.startIndex,
    shuffle: queue.shuffle,
    repeat: queue.repeat,
    source: queue.source,
    radio: queue.radio,
    autoplay_ids: cut.tracks.filter((track) => track.autoplay).map((track) => track.contentId),
  };
}

/**
 * A controller's picture of a screen's queue, for the player's views: the
 * reported tracks in their play order, as far as this client knows them,
 * and for each the place it has in the screen's whole play order, which is
 * what a jump or a removal names. Null until it knows the one playing.
 */
export function musicQueueOfScreen(
  reported: MusicScreenQueue,
  known: ReadonlyMap<string, MusicTrack>,
): { queue: MusicQueueState; screenPositions: number[] } | null {
  const autoplay = new Set(reported.autoplayIds);
  const tracks: MusicTrack[] = [];
  const screenPositions: number[] = [];
  let position = -1;
  reported.ids.forEach((id, index) => {
    const track = known.get(id);
    if (!track) return;
    if (index === reported.position) position = tracks.length;
    tracks.push(autoplay.has(id) ? { ...track, autoplay: true } : track);
    screenPositions.push(reported.offset + index);
  });
  if (position < 0) return null;
  const queue: MusicQueueState = {
    tracks,
    order: tracks.map((_, index) => index),
    position,
    shuffle: reported.shuffle,
    repeat: reported.repeat,
    source: reported.source,
    radio: reported.radio,
    ended: false,
    startCount: 0,
  };
  return { queue, screenPositions };
}

/**
 * The place in a screen's play order that a remote's jump or removal means.
 * The remote names the place it saw the track at and the track: when the
 * queue changed since, the nearest place that holds that track is meant,
 * and none when it holds it nowhere. A remote that names no track is taken
 * at its word.
 */
export function screenQueuePosition(
  queue: Pick<MusicQueueState, "tracks" | "order">,
  position: number,
  trackId: string | undefined,
): number | null {
  const idAt = (at: number) => queue.tracks[queue.order[at] ?? -1]?.contentId;
  if (trackId === undefined) return idAt(position) !== undefined ? position : null;
  if (idAt(position) === trackId) return position;
  let best: number | null = null;
  queue.order.forEach((_, at) => {
    if (idAt(at) !== trackId) return;
    if (best === null || Math.abs(at - position) < Math.abs(best - position)) best = at;
  });
  return best;
}

/**
 * The tracks of a play command that can be played, and the one to start at:
 * `startIndex` names a place in `ids`, and when tracks before it were left
 * out it moves back with them. When the track named is left out itself, the
 * next one that stays starts.
 */
export function playCommandStart<T>(
  ids: readonly string[],
  startIndex: number,
  playable: (id: string, index: number) => T | null,
): { tracks: T[]; start: number } {
  const tracks: T[] = [];
  let start = -1;
  ids.forEach((id, index) => {
    const track = playable(id, index);
    if (!track) return;
    if (start < 0 && index >= startIndex) start = tracks.length;
    tracks.push(track);
  });
  return { tracks, start: start < 0 ? Math.max(0, tracks.length - 1) : start };
}
