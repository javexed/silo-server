import { useCallback, type ReactNode } from "react";

import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Skeleton } from "@/components/ui/skeleton";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { GRID_CLASS } from "./libraryModel";

/** A row of the library's list view: a cover, two lines, and where it leads. */
export function RowLink({
  to,
  title,
  subtitle,
  cover,
}: {
  to: string;
  title: string;
  subtitle?: string;
  cover: ReactNode;
}) {
  return (
    <ViewTransitionLink
      to={to}
      className="hover:bg-muted/50 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 transition-colors"
    >
      <span className="bg-muted text-muted-foreground relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md">
        {cover}
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span dir="auto" className="truncate text-sm font-semibold">
          {title}
        </span>
        {subtitle && (
          <span dir="auto" className="text-muted-foreground truncate text-xs">
            {subtitle}
          </span>
        )}
      </span>
    </ViewTransitionLink>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground py-10 text-center text-sm">{children}</p>;
}

export function GridSkeleton({ round = false }: { round?: boolean }) {
  const t = useT();
  return (
    <div aria-busy="true" className={GRID_CLASS}>
      <span className="sr-only">{t("web.music.home.loading")}</span>
      {Array.from({ length: 12 }).map((_, i) => (
        <Skeleton
          key={i}
          className={cn("aspect-square w-full", round ? "rounded-full" : "rounded-lg")}
        />
      ))}
    </div>
  );
}

/** What every paged tab needs of its listing. */
interface Paged {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
}

/** Loads the next page as the end of the list comes into view. */
export function NextPage({ listing }: { listing: Paged }) {
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = listing;
  const loadNext = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);
  const sentinelRef = useIntersectionObserver({
    onIntersect: loadNext,
    enabled: hasNextPage && !isFetchingNextPage,
  });
  if (!hasNextPage) return null;
  return <div ref={sentinelRef} aria-hidden="true" className="h-10" />;
}
