import { useSyncExternalStore } from "react";

// The television frame and the player are drawn in different places: the
// frame is a page, the player is above all pages, since it plays on from page
// to page. The frame leaves a slot where the player's view goes; the player
// draws into it through a portal, so the view is laid out, focused and
// stepped through as part of the frame.

/** `stage` is the whole screen (now playing, lyrics, ambient); `strip` the line under a browse screen. */
export type TvSlot = "stage" | "strip";

const slots: Record<TvSlot, HTMLElement | null> = { stage: null, strip: null };
const listeners = new Set<() => void>();

export function setTvSlot(slot: TvSlot, element: HTMLElement | null): void {
  if (slots[slot] === element) return;
  slots[slot] = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The element the frame left for a slot, or null while it shows another screen. */
export function useTvSlot(slot: TvSlot): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slots[slot]);
}
