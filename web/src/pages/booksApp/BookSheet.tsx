import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useT } from "@/i18n";
import { BookSheetContext } from "./bookSheet";

/** How far down (of the sheet's height), or how fast (px/ms), a drag closes it. */
const CLOSE_FRACTION = 0.25;
const CLOSE_SPEED = 0.5;
/** A released drag's slide out (or back). */
const CLOSE_MS = 220;
/** The sheet's own slide out (--duration-slow); the page under it then takes the history entry back. */
const EXIT_MS = 400;

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * A book's page as a sheet over the shelf it was opened from, as in Apple
 * Books: a grabber, drag down (from its top, or from anywhere while its page
 * is scrolled to the top) or tap outside to close. Closing goes back in the
 * history, so the browser's back closes it too.
 */
export default function BookSheet({ children }: { children: ReactNode }) {
  const t = useT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setOpen(false);
    window.setTimeout(() => void navigate(-1), reducedMotion() ? 150 : EXIT_MS);
  }, [navigate]);

  // Dragging the sheet down: from the grabber/bar with a pointer (mouse or
  // touch), and with a finger from anywhere while the page is at its top.
  useEffect(() => {
    const sheet = contentRef.current;
    if (!sheet || !scroller) return;
    let start: { y: number; t: number } | null = null;
    let dy = 0;
    let last = { y: 0, t: 0 };
    let speed = 0;

    const begin = (y: number) => {
      start = { y, t: performance.now() };
      last = { y, t: start.t };
      dy = 0;
      speed = 0;
      sheet.style.transition = "none";
    };
    const move = (y: number) => {
      if (!start) return;
      dy = Math.max(0, y - start.y);
      const now = performance.now();
      if (now > last.t) speed = (y - last.y) / (now - last.t);
      last = { y, t: now };
      sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
    };
    const end = () => {
      if (!start) return;
      start = null;
      const shut = dy > sheet.offsetHeight * CLOSE_FRACTION || speed > CLOSE_SPEED;
      sheet.style.transition = reducedMotion() ? "none" : `transform ${CLOSE_MS}ms ease-out`;
      if (shut) {
        sheet.style.transform = "translateY(100%)";
        closing.current = true;
        window.setTimeout(() => void navigate(-1), reducedMotion() ? 0 : CLOSE_MS);
      } else {
        sheet.style.transform = "";
      }
    };

    // A finger anywhere: only once the page is at its top and the finger moves down.
    let touchY: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      touchY =
        event.touches.length === 1 && touch && scroller.scrollTop <= 0 ? touch.clientY : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touchY === null || !touch) return;
      if (!start) {
        if (touch.clientY - touchY < 6 || scroller.scrollTop > 0) {
          if (touch.clientY < touchY) touchY = null; // scrolling the page up
          return;
        }
        begin(touchY);
      }
      event.preventDefault();
      move(touch.clientY);
    };
    const onTouchEnd = () => {
      touchY = null;
      end();
    };

    // The grabber and the bar, with a mouse too.
    const handle = sheet.querySelector<HTMLElement>("[data-book-sheet-handle]");
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.button !== 0) return;
      if ((event.target as HTMLElement).closest("button, a")) return;
      handle?.setPointerCapture(event.pointerId);
      begin(event.clientY);
    };
    const onPointerMove = (event: PointerEvent) => move(event.clientY);
    const onPointerUp = () => end();

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", onTouchEnd);
    sheet.addEventListener("touchcancel", onTouchEnd);
    handle?.addEventListener("pointerdown", onPointerDown);
    handle?.addEventListener("pointermove", onPointerMove);
    handle?.addEventListener("pointerup", onPointerUp);
    handle?.addEventListener("pointercancel", onPointerUp);
    return () => {
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", onTouchEnd);
      sheet.removeEventListener("touchcancel", onTouchEnd);
      handle?.removeEventListener("pointerdown", onPointerDown);
      handle?.removeEventListener("pointermove", onPointerMove);
      handle?.removeEventListener("pointerup", onPointerUp);
      handle?.removeEventListener("pointercancel", onPointerUp);
    };
  }, [navigate, scroller]);

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()}>
      <SheetContent
        ref={contentRef}
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className="books-book-sheet bg-background text-foreground mx-auto h-[calc(100dvh-max(env(safe-area-inset-top,0px),0.75rem)-0.75rem)] w-full max-w-3xl gap-0 rounded-t-[1.25rem] border-x-0 border-t-0 p-0"
      >
        <SheetTitle className="sr-only">{t("web.books.app.name")}</SheetTitle>
        <div
          data-book-sheet-handle=""
          aria-hidden="true"
          className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1"
        >
          <span className="bg-muted-foreground/40 h-1.5 w-9 rounded-full" />
        </div>
        <div
          ref={setScroller}
          className="books-book-sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <BookSheetContext.Provider value={{ close, scroller }}>
            {children}
          </BookSheetContext.Provider>
        </div>
      </SheetContent>
    </Sheet>
  );
}
