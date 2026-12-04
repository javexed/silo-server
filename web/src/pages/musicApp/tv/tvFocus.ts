/** A direction a remote's arrow keys move the focus in. */
export type TvDirection = "up" | "down" | "left" | "right";

/** Where a control is on the screen, as getBoundingClientRect gives it. */
export interface TvBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How much more a step aside counts than a step ahead. */
const ASIDE_WEIGHT = 3;
/** Two boxes this close along the way are side by side, not one after the other. */
const SLACK = 2;

/**
 * The control a press of an arrow key goes to from `from`: the nearest one
 * that lies that way. A control straight ahead (its span across the way
 * overlaps the current one's) comes before a nearer one off to the side, so
 * that Down from a row's third tile lands on the tile under it; Left and
 * Right go to nothing that is not level with the control. -1 when nothing
 * lies that way.
 */
export function nextTvFocus(
  from: TvBox,
  candidates: readonly TvBox[],
  direction: TvDirection,
): number {
  const horizontal = direction === "left" || direction === "right";
  const forward = direction === "right" || direction === "down";
  // Along the way, and across it.
  const near = (box: TvBox) => (horizontal ? box.left : box.top);
  const far = (box: TvBox) => (horizontal ? box.right : box.bottom);
  const low = (box: TvBox) => (horizontal ? box.top : box.left);
  const high = (box: TvBox) => (horizontal ? box.bottom : box.right);

  let best = -1;
  let bestScore = Infinity;
  candidates.forEach((box, index) => {
    const ahead = forward ? near(box) - far(from) : near(from) - far(box);
    if (ahead < -SLACK) return;
    // A box that starts where this one does is the same place, not a step on.
    const moved = forward ? near(box) > near(from) + SLACK : far(box) < far(from) - SLACK;
    if (!moved) return;
    const overlap = Math.min(high(box), high(from)) - Math.max(low(box), low(from));
    // Left and Right stay in their row: a control in another row is no step
    // sideways, however near. Up and Down may land aside, as from a row of
    // tiles to a short row of buttons.
    if (horizontal && overlap <= 0) return;
    const aside =
      overlap > 0 ? 0 : Math.abs((low(box) + high(box)) / 2 - (low(from) + high(from)) / 2);
    const score = Math.max(0, ahead) + aside * ASIDE_WEIGHT;
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}
