import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

import { v2 } from "@/api/v2/request";
import type { components } from "@/api/v2/schema";
import {
  listedVisualizerPacks,
  setListedVisualizerPacks,
  type VisualizerPack,
  type VisualizerPackNeed,
  type VisualizerPackSetting,
} from "@/lib/music/visualizerPacks";
import { catalogKeys } from "./keys";

type WirePack = components["schemas"]["MusicVisualizerPack"];

/** A pack as the server lists it, in the app's own words. */
export function visualizerPackOf(pack: WirePack): VisualizerPack {
  return {
    id: pack.id,
    name: pack.name,
    revision: pack.revision,
    needs: pack.needs as VisualizerPackNeed[],
    tier: pack.tier,
    coversView: pack.covers_view,
    frameRate: pack.frame_rate,
    qualityLevels: pack.quality_levels,
    stereo: pack.stereo,
    settings: pack.settings as VisualizerPackSetting[],
    frameUrl: pack.frame_url,
  };
}

/**
 * Asks the server which packs a television may draw and keeps the answer for
 * the page (visualizerPacks.ts). Asked again now and then: a pack an
 * administrator adds shows up without a reload.
 */
export function useVisualizerPackList(enabled = true): void {
  const { data, isError } = useQuery({
    queryKey: catalogKeys.musicVisualizerPacks(),
    queryFn: ({ signal }) =>
      v2("GET /api/v2/catalog/music-visualizer-packs", { signal }).then((body) =>
        body.packs.map(visualizerPackOf),
      ),
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });
  useEffect(() => {
    if (data) setListedVisualizerPacks(data);
    // A server that does not say: no packs but the app's own, and no waiting for them.
    else if (isError && listedVisualizerPacks() === null) setListedVisualizerPacks([]);
  }, [data, isError]);
}
