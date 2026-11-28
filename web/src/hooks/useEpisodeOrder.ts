import { useCallback, useState } from "react";

export type EpisodeOrder = "asc" | "desc";

const keyFor = (seriesId: number | string) => `silo.episodeOrder.${seriesId}`;

function read(seriesId: number | string | undefined | null): EpisodeOrder {
  if (seriesId == null) return "asc";
  try {
    return localStorage.getItem(keyFor(seriesId)) === "desc" ? "desc" : "asc";
  } catch {
    return "asc";
  }
}

/**
 * The order a series' episodes are listed in on its series and season pages,
 * remembered per series in this browser. Oldest first unless the viewer chose
 * newest first for that series.
 */
export function useEpisodeOrder(seriesId: number | string | undefined | null) {
  const [state, setState] = useState(() => ({ id: seriesId, order: read(seriesId) }));
  const order = state.id === seriesId ? state.order : read(seriesId);
  const toggle = useCallback(() => {
    const next: EpisodeOrder = order === "desc" ? "asc" : "desc";
    if (seriesId != null) {
      try {
        if (next === "desc") localStorage.setItem(keyFor(seriesId), "desc");
        else localStorage.removeItem(keyFor(seriesId));
      } catch {
        // Storage unavailable: the choice lasts for this page view only.
      }
    }
    setState({ id: seriesId, order: next });
  }, [order, seriesId]);
  return { order, toggle };
}

export function orderEpisodes<T>(episodes: T[], order: EpisodeOrder): T[] {
  return order === "desc" ? episodes.slice().reverse() : episodes;
}
