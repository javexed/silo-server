import { createContext, useContext, useMemo, useSyncExternalStore } from "react";

import type { UserLibrary } from "@/api/types";
import { useUserLibraries } from "@/hooks/queries/libraries";
import { isMusicLibraryType } from "@/pages/libraryPageSearchParams";
import { storage } from "@/utils/storage";

// The app plays one music library at a time. Most servers have one; with
// several, the one last chosen in this browser.
const listeners = new Set<() => void>();

export function chooseMusicAppLibrary(id: number): void {
  storage.set(storage.KEYS.MUSIC_APP_LIBRARY, String(id));
  for (const listener of listeners) listener();
}

export interface MusicAppLibraries {
  /** The music libraries the profile may open; undefined until they are read. */
  libraries: readonly UserLibrary[] | undefined;
  /** The one the app shows; null when the profile has none. */
  library: UserLibrary | null;
  isLoading: boolean;
  isError: boolean;
}

export function useMusicAppLibraries(): MusicAppLibraries {
  const { data, isLoading, isError } = useUserLibraries();
  const chosen = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => storage.get(storage.KEYS.MUSIC_APP_LIBRARY),
  );
  return useMemo(() => {
    const libraries = data?.filter((library) => isMusicLibraryType(library.type));
    const library =
      libraries?.find((entry) => String(entry.id) === chosen) ?? libraries?.[0] ?? null;
    return { libraries, library, isLoading, isError: isError && !data };
  }, [chosen, data, isError, isLoading]);
}

/** The music library the app shows; 0 while there is none. */
export const MusicAppLibraryContext = createContext(0);

export function useMusicAppLibraryId(): number {
  return useContext(MusicAppLibraryContext);
}
