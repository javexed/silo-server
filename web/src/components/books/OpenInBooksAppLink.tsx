import { ExternalLink } from "lucide-react";

import ViewTransitionLink from "@/components/ViewTransitionLink";
import { useT } from "@/i18n";
import { BOOKS_APP_HOME } from "@/lib/books/app";
import { cn } from "@/lib/utils";
import { chooseBooksAppLibrary } from "@/pages/booksApp/booksLibraryChoice";

/**
 * Under an ebook library in the full site's sidebar: the way into Silo Books,
 * which opens on the library the link was followed from.
 */
export default function OpenInBooksAppLink({
  libraryId,
  onNavigate,
  className,
}: {
  libraryId: number;
  onNavigate?: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <ViewTransitionLink
      to={BOOKS_APP_HOME}
      onClick={() => {
        chooseBooksAppLibrary(libraryId);
        onNavigate?.();
      }}
      className={cn(
        "text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 text-sm font-semibold",
        className,
      )}
    >
      <ExternalLink aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
      {t("web.books.app.open")}
    </ViewTransitionLink>
  );
}
