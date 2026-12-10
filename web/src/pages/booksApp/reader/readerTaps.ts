/**
 * Where a tap on the page lands: the outer thirds turn the page, the middle
 * shows or hides the reader's controls.
 */
export type ReaderTapZone = "left" | "middle" | "right";

export function tapZone(x: number, width: number): ReaderTapZone {
  if (width <= 0) return "middle";
  if (x < width / 3) return "left";
  if (x > (width * 2) / 3) return "right";
  return "middle";
}

/** What a tap in `zone` does in a book read left to right, or right to left. */
export function tapAction(zone: ReaderTapZone, rtl: boolean): "prev" | "next" | "controls" {
  if (zone === "middle") return "controls";
  return (zone === "left") !== rtl ? "prev" : "next";
}

/** How far, in CSS pixels, a press may move and still count as a tap rather than a swipe. */
export const TAP_SLOP = 10;

export function movedTooFar(
  from: { x: number; y: number } | null,
  to: { x: number; y: number },
): boolean {
  if (!from) return false;
  return Math.hypot(to.x - from.x, to.y - from.y) > TAP_SLOP;
}

/**
 * The minutes the engine estimates are left in the section (about a chapter),
 * whole and at least one, or null when it has no estimate.
 */
export function minutesLeft(estimate: number | undefined): number | null {
  if (estimate === undefined || !Number.isFinite(estimate) || estimate < 0) return null;
  return Math.max(1, Math.round(estimate));
}
