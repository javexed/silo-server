import { useEffect, type RefObject } from "react";
import { useNavigate } from "react-router";

import { hasEarlierEntry } from "@/lib/navigationHistory";

/** How close to the leading edge a swipe back starts, in CSS pixels. */
const EDGE = 20;
/** How far across (of the width), or how fast (px/ms), a released swipe goes back. */
const BACK_FRACTION = 1 / 3;
const BACK_SPEED = 0.5;
const SETTLE_MS = 220;

/** A swipe has just taken the page back: the page behind is already in view, so it does not slide in again. */
let swiped = false;
export function takeSwipedBack(): boolean {
  const was = swiped;
  swiped = false;
  return was;
}

/**
 * Whether this window has no back gesture of its own: the app installed on
 * an iPhone's or iPad's home screen. Safari's tabs have one, and Android
 * has the system's.
 */
export function needsEdgeSwipe(): boolean {
  if (typeof window === "undefined") return false;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone && window.matchMedia("(max-width: 63.99rem)").matches;
}

/**
 * Swiping in from the leading edge goes back, as on iOS: the page follows
 * the finger; let go past a third of the width (or with a flick) and the page
 * behind comes back, otherwise the page springs back. Not while a sheet is
 * up, and not on the first page.
 */
export function useEdgeSwipeBack(page: RefObject<HTMLElement | null>): void {
  const navigate = useNavigate();
  useEffect(() => {
    if (!needsEdgeSwipe()) return;
    const rtl = () => document.documentElement.dir === "rtl";
    let from: { x: number; y: number } | null = null;
    let engaged = false;
    let dx = 0;
    let last = { x: 0, t: 0 };
    let speed = 0;

    const reset = (element: HTMLElement) => {
      element.style.transition = "";
      element.style.transform = "";
      element.style.boxShadow = "";
    };
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      from = null;
      engaged = false;
      if (event.touches.length !== 1 || !touch) return;
      const atEdge = rtl() ? touch.clientX >= window.innerWidth - EDGE : touch.clientX <= EDGE;
      // A sheet or dialog is up: its own gestures.
      if (!atEdge || document.querySelector('[role="dialog"]') || !hasEarlierEntry()) return;
      from = { x: touch.clientX, y: touch.clientY };
      last = { x: touch.clientX, t: performance.now() };
      dx = 0;
      speed = 0;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      const element = page.current;
      if (!from || !touch || !element) return;
      const across = (touch.clientX - from.x) * (rtl() ? -1 : 1);
      if (!engaged) {
        const down = Math.abs(touch.clientY - from.y);
        if (down > 10 && down > Math.abs(across)) {
          from = null; // a scroll, not a swipe
          return;
        }
        if (across < 8) return;
        engaged = true;
        element.style.transition = "none";
        element.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.25)";
      }
      event.preventDefault();
      dx = Math.max(0, across);
      const now = performance.now();
      if (now > last.t) speed = ((touch.clientX - last.x) * (rtl() ? -1 : 1)) / (now - last.t);
      last = { x: touch.clientX, t: now };
      element.style.transform = `translateX(${rtl() ? -dx : dx}px)`;
    };
    const onEnd = () => {
      const element = page.current;
      if (!from || !engaged || !element) {
        from = null;
        return;
      }
      from = null;
      engaged = false;
      const back = dx > window.innerWidth * BACK_FRACTION || speed > BACK_SPEED;
      element.style.transition = `transform ${SETTLE_MS}ms ease-out`;
      if (back) {
        element.style.transform = `translateX(${rtl() ? "-100%" : "100%"})`;
        window.setTimeout(() => {
          swiped = true;
          void navigate(-1);
          // The page shown next is a new element; this one may linger a frame.
          requestAnimationFrame(() => reset(element));
        }, SETTLE_MS);
      } else {
        element.style.transform = "";
        window.setTimeout(() => reset(element), SETTLE_MS);
      }
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [navigate, page]);
}
