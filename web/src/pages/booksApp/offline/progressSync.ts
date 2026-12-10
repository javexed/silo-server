import { useEffect } from "react";

import { listUnsyncedProgress, offlineStoreAvailable } from "@/lib/books/offlineStore";
import { sendProgress } from "./sendProgress";
import { booksProfileId } from "./downloads";

let running = false;

/** Sends the places reached in downloaded books while offline; the server keeps the newer. */
export async function syncOfflineProgress(): Promise<void> {
  const profileId = booksProfileId();
  if (running || !profileId || !offlineStoreAvailable() || !navigator.onLine) return;
  running = true;
  try {
    for (const entry of await listUnsyncedProgress(profileId)) {
      if (!(await sendProgress(entry))) break;
    }
  } catch {
    // Tried again at the next start or when the connection comes back.
  } finally {
    running = false;
  }
}

/** While signed in: send offline reading at start and whenever the connection returns. */
export function useOfflineProgressSync(): void {
  useEffect(() => {
    void syncOfflineProgress();
    const onOnline = () => void syncOfflineProgress();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
}
