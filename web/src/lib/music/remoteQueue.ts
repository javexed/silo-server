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
): { tracks: T[]; startIndex: number } {
  const start = Math.min(Math.max(0, startIndex), Math.max(0, tracks.length - 1));
  if (tracks.length <= limit) return { tracks: [...tracks], startIndex: start };
  const from = Math.max(0, Math.min(start - KEPT_BEFORE, tracks.length - limit));
  return { tracks: tracks.slice(from, from + limit), startIndex: start - from };
}

/** What a screen reports of its queue: the tracks in play order, by id. */
export function musicScreenQueueOf(queue: MusicQueueState): Record<string, unknown> {
  const inOrder = queue.order.map((index) => queue.tracks[index]!);
  const cut = cutMusicRemoteQueue(inOrder, queue.position);
  return {
    ids: cut.tracks.map((track) => track.contentId),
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
 * reported tracks in their play order, as far as this client knows them.
 * Null until it knows the one playing.
 */
export function musicQueueOfScreen(
  reported: MusicScreenQueue,
  known: ReadonlyMap<string, MusicTrack>,
): MusicQueueState | null {
  const autoplay = new Set(reported.autoplayIds);
  const tracks: MusicTrack[] = [];
  let position = -1;
  reported.ids.forEach((id, index) => {
    const track = known.get(id);
    if (!track) return;
    if (index === reported.position) position = tracks.length;
    tracks.push(autoplay.has(id) ? { ...track, autoplay: true } : track);
  });
  if (position < 0) return null;
  return {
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
}
