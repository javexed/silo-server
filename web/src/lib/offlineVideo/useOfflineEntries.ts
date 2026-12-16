import { useEffect, useState, useSyncExternalStore } from "react";
import { storage } from "@/utils/storage";
import {
  listEntries,
  offlineDownloadsVersion,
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
      // Offline the last chosen profile is still remembered on this device.
      const profileId = storage.get(storage.KEYS.PROFILE_ID);
      setEntries(profileId ? all.filter((entry) => entry.profileId === profileId) : all);
    });
    return () => {
      current = false;
    };
  }, [version]);
  return entries;
}
