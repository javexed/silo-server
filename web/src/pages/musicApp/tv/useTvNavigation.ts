import { useEffect, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router";

import { MUSIC_TV_PATH } from "@/lib/music/app";
import { hasEarlierEntry } from "@/lib/navigationHistory";
import { nextTvFocus, type TvDirection } from "./tvFocus";

/** What a remote can land on: real controls that are on the page and enabled. */
const FOCUSABLE =
  "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [role='slider'], [tabindex='0']";

const DIRECTIONS: Record<string, TvDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** The keys a remote's Back button sends, by browser. */
const BACK_KEYS = new Set(["Escape", "BrowserBack", "GoBack", "Backspace"]);

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      element.closest("[inert], [aria-hidden='true']") === null &&
      element.tabIndex >= 0,
  );
}

/** Puts the focus on a screen's first control: the one it marks, or its first. */
export function focusTvDefault(root: HTMLElement): void {
  const marked = root.querySelector<HTMLElement>("[data-tv-default]:not([disabled])");
  const target = marked && marked.getClientRects().length > 0 ? marked : focusables(root)[0];
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * A remote's keys for the television frame. The arrow keys move the focus to
 * the nearest control that way, by where the controls are on the screen, and
 * bring it into view; OK is the browser's own Enter on a button or a link;
 * Back leaves a screen for the one before, and now playing for nothing. A
 * focused slider keeps Left and Right for itself, and a text field all four.
 */
export function useTvNavigation(rootRef: RefObject<HTMLElement | null>) {
  const navigate = useNavigate();
  const { pathname, key } = useLocation();

  // A screen starts with the focus on its first control. Screens arrive in
  // pieces (a page's code, then its rows, the player's view through its
  // slot), so the focus is put again as they do, for as long as no key moved
  // it: onto the control the screen marks once that is there, and back onto
  // the screen whenever the control that had it went away.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let placed: HTMLElement | null = null;
    let touched = false;
    let frame = 0;
    const place = () => {
      frame = 0;
      const active = document.activeElement;
      const lost =
        !(active instanceof HTMLElement) || active === document.body || !root.contains(active);
      if (lost) touched = false;
      if (!lost && (touched || active !== placed)) return;
      if (!lost && placed?.hasAttribute("data-tv-default")) return;
      focusTvDefault(root);
      placed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(place);
    };
    const onKey = () => {
      touched = true;
    };
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    document.addEventListener("keydown", onKey, true);
    schedule();
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onKey, true);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [key, rootRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const typing =
        active !== null &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable);

      if (BACK_KEYS.has(event.key)) {
        if (typing && event.key === "Backspace") return;
        // An open menu or dialog closes itself on Escape.
        if (document.querySelector("[role='menu'], [role='dialog']")) return;
        if (pathname === MUSIC_TV_PATH) return;
        event.preventDefault();
        if (hasEarlierEntry()) void navigate(-1);
        else void navigate(MUSIC_TV_PATH, { replace: true });
        return;
      }

      const direction = DIRECTIONS[event.key];
      if (!direction || typing) return;
      const sideways = direction === "left" || direction === "right";
      if (sideways && active?.getAttribute("role") === "slider") return;
      if (active?.tagName === "SELECT") return;

      event.preventDefault();
      const candidates = focusables(root);
      if (!active || !root.contains(active)) {
        focusTvDefault(root);
        return;
      }
      const others = candidates.filter((element) => element !== active);
      const next = nextTvFocus(
        active.getBoundingClientRect(),
        others.map((element) => element.getBoundingClientRect()),
        direction,
      );
      const target = others[next];
      if (!target) return;
      target.focus({ preventScroll: true });
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: calm ? "auto" : "smooth",
      });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [navigate, pathname, rootRef]);
}
