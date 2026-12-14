import { useLocation } from "react-router";

import type { UserLibrary } from "@/api/types";
import OpenInBooksAppLink from "@/components/books/OpenInBooksAppLink";
import { isEbookLibraryType } from "@/pages/libraryPageSearchParams";

/**
 * The ebook library the current page belongs to: the library's own page, or
 * an item opened from it. Null anywhere else.
 */
function useEbookContextLibrary(libraries: readonly UserLibrary[] | undefined): UserLibrary | null {
  const { pathname, search } = useLocation();
  const libraryId =
    /^\/library\/(\d+)/.exec(pathname)?.[1] ??
    (pathname.startsWith("/item/") ? new URLSearchParams(search).get("libraryId") : null);
  if (!libraryId) return null;
  return (
    (libraries ?? []).find(
      (library) => String(library.id) === libraryId && isEbookLibraryType(library.type),
    ) ?? null
  );
}

/** The sidebar's way into Silo Books, shown on an ebook library's pages, as music's is. */
export default function BooksSidebarLink({
  libraries,
  show,
  onNavigate,
}: {
  libraries: readonly UserLibrary[] | undefined;
  /** False on the collapsed rail. */
  show: boolean;
  onNavigate?: () => void;
}) {
  const library = useEbookContextLibrary(libraries);
  if (!library || !show) return null;
  return <OpenInBooksAppLink libraryId={library.id} onNavigate={onNavigate} className="px-3" />;
}
