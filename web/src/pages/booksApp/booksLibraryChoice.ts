import { createContext, useContext, useMemo, useSyncExternalStore } from "react";

import type { UserLibrary } from "@/api/types";
import { useUserLibraries } from "@/hooks/queries/libraries";
import { isEbookLibraryType } from "@/pages/libraryPageSearchParams";
import { storage } from "@/utils/storage";

// The app shows one ebook library at a time. Most servers have one; with
// several, the one last chosen in this browser.
const listeners = new Set<() => void>();

export function chooseBooksAppLibrary(id: number): void {
  storage.set(storage.KEYS.BOOKS_APP_LIBRARY, String(id));
  for (const listener of listeners) listener();
}

export interface BooksAppLibraries {
  /** The ebook libraries the profile may open; undefined until they are read. */
  libraries: readonly UserLibrary[] | undefined;
  /** The one the app shows; null when the profile has none. */
  library: UserLibrary | null;
}

export function useBooksAppLibraries(): BooksAppLibraries {
  const { data } = useUserLibraries();
  const chosen = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => storage.get(storage.KEYS.BOOKS_APP_LIBRARY),
  );
  return useMemo(() => {
    const libraries = data?.filter((library) => isEbookLibraryType(library.type));
    const library =
      libraries?.find((entry) => String(entry.id) === chosen) ?? libraries?.[0] ?? null;
    return { libraries, library };
  }, [chosen, data]);
}

/** The ebook library the app shows; 0 while there is none. */
export const BooksAppLibraryContext = createContext(0);

export function useBooksAppLibraryId(): number {
  return useContext(BooksAppLibraryContext);
}
