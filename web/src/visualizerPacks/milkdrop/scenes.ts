// Milkdrop's scenes, as the listener meets them: a preset is a scene, with a
// name to show. One can be passed over for the next, or hidden for good on
// the television, which keeps the keys of the hidden ones (tvSettings.ts)
// and tells the pack of them; the pack says which scene shows and whether it
// can be hidden, and takes "next" and "hide" from the ambient view's buttons
// and from a remote.

/** Milkdrop's two sets, by the styles they are: the calm presets and the wild ones. */
export type MilkdropSet = "milkdrop_calm" | "milkdrop";

/** A set never shows fewer scenes than this: hiding stops there. */
export const MIN_SCENES = 2;

/** How a hidden scene is kept: by its set and its preset's name, as it was before Milkdrop was a pack. */
export function sceneKey(set: MilkdropSet, name: string): string {
  return `${set}:${name}`;
}

/**
 * The scenes of a set that are hidden, by name. A set that what is kept
 * would leave with fewer than {@link MIN_SCENES} shows all of its scenes.
 */
export function hiddenScenesOf(
  set: MilkdropSet,
  names: readonly string[],
  kept: readonly string[],
): ReadonlySet<string> {
  const keys = new Set(kept);
  const hidden = new Set(names.filter((name) => keys.has(sceneKey(set, name))));
  return names.length - hidden.size < MIN_SCENES ? new Set() : hidden;
}

/** Whether a scene can be hidden: it shows, and the set would keep {@link MIN_SCENES} without it. */
export function canHideScene(
  set: MilkdropSet,
  names: readonly string[],
  kept: readonly string[],
  name: string,
): boolean {
  const hidden = hiddenScenesOf(set, names, kept);
  return names.includes(name) && !hidden.has(name) && names.length - hidden.size - 1 >= MIN_SCENES;
}

/** What is kept with one more scene hidden. */
export function withSceneHidden(kept: readonly string[], set: MilkdropSet, name: string): string[] {
  const key = sceneKey(set, name);
  return kept.includes(key) ? [...kept] : [...kept, key];
}

/**
 * The turn of the next scene to show: the first from `turn` on, going around
 * `order`, that is not hidden. `turn` itself when every scene is.
 */
export function nextSceneTurn(
  order: readonly string[],
  turn: number,
  hidden: ReadonlySet<string>,
): number {
  for (let step = 0; step < order.length; step++) {
    if (!hidden.has(order[(turn + step) % order.length]!)) return turn + step;
  }
  return turn;
}
