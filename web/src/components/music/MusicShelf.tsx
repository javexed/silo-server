import { useId, type ReactNode } from "react";

import { useMusicHref } from "@/components/music/musicHref";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { cn } from "@/lib/utils";

/**
 * A titled row that scrolls sideways: albums or artists on the Listen now
 * page and under an album. `children` are the row's `<li>` items.
 */
export default function MusicShelf({
  title,
  action,
  className,
  children,
}: {
  title: string;
  /** A link at the end of the heading, e.g. to the whole list. */
  action?: { label: string; to: string };
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  const resolve = useMusicHref();
  return (
    <section aria-labelledby={headingId} className={cn("grid min-w-0 gap-3", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="font-display text-xl font-bold tracking-tight">
          {title}
        </h2>
        {action && (
          <ViewTransitionLink
            to={resolve(action.to)}
            className="text-muted-foreground hover:text-foreground -my-3 flex min-h-11 shrink-0 items-center text-sm font-semibold"
          >
            {action.label}
          </ViewTransitionLink>
        )}
      </div>
      {/* The negative margin and matching padding let a card's focus ring and
          hover growth show at the row's edges. */}
      <ul className="-mx-1 flex list-none gap-4 overflow-x-auto px-1 pt-1 pb-3 [scrollbar-width:thin] sm:gap-5">
        {children}
      </ul>
    </section>
  );
}

/** The width of one card of a shelf. */
export const SHELF_CARD_CLASS = "w-36 shrink-0 sm:w-40 lg:w-44";
