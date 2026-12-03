import { useEffect, useRef, type Dispatch } from "react";

import { fetchMusicRadio, RADIO_BATCH, useMusicAutoplay } from "@/lib/music/radio";
import type { MusicQueueAction, MusicQueueState } from "./musicQueue";

/** A radio is extended while fewer than this many tracks are left to play. */
const RADIO_LOW_WATER = 5;
/** Autoplay goes by the last few tracks played. */
const AUTOPLAY_SEEDS = 5;

/**
 * Keeps a queue from running out. A queue started as a radio is extended with
 * more of the same before its end; any other queue, while autoplay is on and
 * repeat is off, gets similar tracks added once its last track is playing,
 * seeded from the last few tracks, and is extended the same way from then on.
 * The server chooses the tracks; this decides when to ask, and tells it what
 * is queued and what was skipped early.
 */
export function useMusicRadio({
  queue,
  dispatch,
  profileId,
  skipped,
}: {
  queue: MusicQueueState;
  dispatch: Dispatch<MusicQueueAction>;
  profileId: string | null;
  /** The tracks skipped early in this session; read when a request is made. */
  skipped: { readonly current: readonly string[] };
}) {
  const autoplay = useMusicAutoplay(profileId);
  // One request at a time, and no more for a queue the server had nothing for.
  const pending = useRef<AbortController | null>(null);
  const exhausted = useRef<number | null>(null);

  const upcoming = queue.order.length - 1 - queue.position;
  const continuing = queue.tracks.some((track) => track.autoplay);
  const wanted =
    queue.order.length > 0 &&
    queue.repeat === "off" &&
    (queue.radio !== null
      ? upcoming < RADIO_LOW_WATER
      : autoplay && upcoming < (continuing ? RADIO_LOW_WATER : 1));
  // The queue a request was made for: a new queue voids the request.
  const queueKey = queue.tracks[0]?.contentId ?? "";
  const length = queue.tracks.length;

  useEffect(() => {
    if (!wanted || pending.current || exhausted.current === length) return;
    const played = queue.order.map((index) => queue.tracks[index]!);
    const controller = new AbortController();
    pending.current = controller;
    fetchMusicRadio({
      seed: queue.radio ?? {
        kind: "tracks",
        trackIds: played
          .slice(Math.max(0, queue.position + 1 - AUTOPLAY_SEEDS), queue.position + 1)
          .map((track) => track.contentId),
      },
      libraryId: played[queue.position]?.libraryId,
      queued: played.map((track) => track.contentId),
      skipped: skipped.current,
      limit: RADIO_BATCH,
      signal: controller.signal,
    })
      .then((tracks) => {
        if (controller.signal.aborted) return;
        if (tracks.length === 0) exhausted.current = length;
        else dispatch({ type: "append", tracks, autoplay: true });
      })
      .catch(() => {
        // The queue plays on without more; the next track change asks again.
      })
      .finally(() => {
        if (pending.current === controller) pending.current = null;
      });
    // The request is for the queue as it is now; `queue` changes with every
    // track, which is when to look again.
  }, [dispatch, length, queue, skipped, wanted]);

  // A new queue is not answered by a request made for the last one.
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
      exhausted.current = null;
    },
    [queueKey],
  );

  return { autoplay };
}
