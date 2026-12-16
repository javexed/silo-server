import { useEffect, useState, useSyncExternalStore } from "react";
import {
  listEntries,
  offlineDownloadsVersion,
  rememberedProfileId,
  subscribeOfflineDownloads,
  type OfflineEntry,
} from "./store";

/**
 * This profile's downloads on this device, re-read whenever the engine
 * changes one. `null` until the first read finishes.
 */
export function useOfflineEntries(): OfflineEntry[] | null {
  const version = useSyncExternalStore(subscribeOfflineDownloads, offlineDownloadsVersion);
  const [entries, setEntries] = useState<OfflineEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    void listEntries().then((all) => {
      if (!current) return;
      // Offline the last chosen profile is still remembered on this device;
      // with none remembered, nothing is shown.
      const profileId = rememberedProfileId();
      setEntries(profileId ? all.filter((entry) => entry.profileId === profileId) : []);
    });
    return () => {
      current = false;
    };
  }, [version]);
  return entries;
}
