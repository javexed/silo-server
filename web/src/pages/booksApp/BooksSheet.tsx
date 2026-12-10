import type { ReactNode } from "react";

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * A sheet that rises from the bottom of the screen, as iOS's do: rounded top
 * corners, a grabber, its title centred, and room for the home indicator.
 */
export default function BooksSheet({
  open,
  onOpenChange,
  title,
  action,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** A button at the end of the title row, e.g. Done. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className={cn(
          "books-sheet bg-popover text-popover-foreground mx-auto max-h-[85dvh] w-full max-w-xl gap-0 rounded-t-[1.25rem] border-x-0 border-t-0",
          className,
        )}
      >
        <div aria-hidden="true" className="flex justify-center pt-2 pb-1">
          <span className="bg-muted-foreground/40 h-1.5 w-9 rounded-full" />
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pb-2">
          <span />
          <SheetTitle className="text-center text-base font-semibold">{title}</SheetTitle>
          <div className="flex justify-end">{action}</div>
        </div>
        <div className="books-sheet-body min-h-0 overflow-y-auto overscroll-contain px-4">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
