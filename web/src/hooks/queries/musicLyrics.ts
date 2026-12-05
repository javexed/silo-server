import { useQuery } from "@tanstack/react-query";

import { v2 } from "@/api/v2/request";
import { catalogKeys } from "./keys";

/** One line of a track's lyrics; `startMs` when the lyrics are synced. */
export interface MusicLyricLine {
  startMs?: number;
  text: string;
}

/** A track's lyrics as the server parsed them; no lines for a track without any. */
export interface MusicLyrics {
  synced: boolean;
  lines: MusicLyricLine[];
}

/** A track's lyrics. They change only when its file does, so they are kept a while. */
export function useMusicTrackLyrics(trackId: string | undefined) {
  return useQuery({
    queryKey: catalogKeys.musicLyrics(trackId ?? ""),
    queryFn: ({ signal }): Promise<MusicLyrics> =>
      v2("GET /api/v2/catalog/music-tracks/{track_id}/lyrics", {
        path: { track_id: trackId! },
        signal,
      }).then((body) => ({
        synced: body.synced,
        lines: body.lines.map((line) => ({ startMs: line.start_ms, text: line.text })),
      })),
    enabled: !!trackId,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/** How far ahead of its time a line becomes the current one, so the eye is there first. */
export const LYRIC_LEAD_MS = 200;

/**
 * The line being sung `seconds` into the track: the last one whose time has
 * come. -1 before the first line, and for lyrics that are not synced.
 */
export function currentLyricLine(lyrics: MusicLyrics, seconds: number): number {
  if (!lyrics.synced) return -1;
  const now = seconds * 1000 + LYRIC_LEAD_MS;
  let low = 0;
  let high = lyrics.lines.length - 1;
  let current = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((lyrics.lines[middle]!.startMs ?? 0) <= now) {
      current = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return current;
}
