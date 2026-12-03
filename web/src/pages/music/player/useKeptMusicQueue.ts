import { useEffect, useRef } from "react";

import { currentTrack, type MusicQueueState } from "./musicQueue";
import { saveMusicPosition, saveMusicQueue } from "./musicQueueStore";

/** How often the place in the track is kept while it plays. */
const POSITION_INTERVAL_MS = 5000;

/**
 * Keeps the queue and the place in its track in this browser while the player
 * is up, so that a reload or a restart finds them: the queue whenever it
 * changes, the place every few seconds of playing, at a pause and as the
 * page goes away.
 */
export function useKeptMusicQueue({
  queue,
  profileId,
  playing,
  currentTime,
}: {
  queue: MusicQueueState;
  profileId: string | null;
  playing: boolean;
  currentTime: number;
}) {
  useEffect(() => {
    if (queue.tracks.length > 0) saveMusicQueue(profileId, queue);
  }, [profileId, queue]);

  const trackId = currentTrack(queue)?.contentId ?? null;
  const timeRef = useRef(currentTime);
  useEffect(() => {
    timeRef.current = currentTime;
  });
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (!trackId) return;
    const save = () => saveMusicPosition(profileId, trackId, timeRef.current);
    // A pause keeps the place; a player that has not played yet has none to keep.
    if (!playing) {
      if (wasPlaying.current) save();
      wasPlaying.current = false;
      return;
    }
    wasPlaying.current = true;
    const id = window.setInterval(save, POSITION_INTERVAL_MS);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("pagehide", save);
    };
  }, [playing, profileId, trackId]);
}
