import { useSyncExternalStore } from "react";

import type { MilkdropStyle } from "./visualizerSupport";

// Milkdrop's scenes, as the listener meets them: a preset is a scene, with a
// name to show. One can be passed over for the next, or hidden for good on
// this television (tvSettings.ts keeps which). The picture (TvMilkdrop.tsx)
// says here which scene it shows, and takes "next" and "hide" from the
// ambient view's buttons and from a remote. Nothing here loads the presets:
// the view and the remote know a scene only by what the picture says of it.

/** A set never shows fewer scenes than this: hiding stops there. */
export const MIN_SCENES = 2;

/** How a hidden scene is kept: by its set and its preset's name. */
export function sceneKey(set: MilkdropStyle, name: string): string {
  return `${set}:${name}`;
}

/**
 * The scenes of a set that are hidden, by name. A set that what is kept
 * would leave with fewer than {@link MIN_SCENES} shows all of its scenes.
 */
export function hiddenScenesOf(
  set: MilkdropStyle,
  names: readonly string[],
  kept: readonly string[],
): ReadonlySet<string> {
  const keys = new Set(kept);
  const hidden = new Set(names.filter((name) => keys.has(sceneKey(set, name))));
  return names.length - hidden.size < MIN_SCENES ? new Set() : hidden;
}

/** Whether a scene can be hidden: it shows, and the set would keep {@link MIN_SCENES} without it. */
export function canHideScene(
  set: MilkdropStyle,
  names: readonly string[],
  kept: readonly string[],
  name: string,
): boolean {
  const hidden = hiddenScenesOf(set, names, kept);
  return names.includes(name) && !hidden.has(name) && names.length - hidden.size - 1 >= MIN_SCENES;
}

/** What is kept with one more scene hidden. */
export function withSceneHidden(
  kept: readonly string[],
  set: MilkdropStyle,
  name: string,
): string[] {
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

/** The scene the picture shows. */
export interface MilkdropScene {
  set: MilkdropStyle;
  /** The preset's name, which is what a hidden scene is kept by. */
  name: string;
  /** The name to show. */
  title: string;
  canHide: boolean;
  /** Goes up when a scene is asked for by hand: its name is shown then. */
  asked: number;
}

export type MilkdropSceneCommand = "next" | "hide";

let scene: MilkdropScene | null = null;
let actor: ((command: MilkdropSceneCommand) => void) | null = null;
const listeners = new Set<() => void>();

/** The picture says which scene it shows, or with null that it is gone. */
export function setMilkdropScene(next: MilkdropScene | null): void {
  if (
    scene === next ||
    (scene &&
      next &&
      scene.set === next.set &&
      scene.name === next.name &&
      scene.canHide === next.canHide &&
      scene.asked === next.asked)
  ) {
    return;
  }
  scene = next;
  for (const listener of listeners) listener();
}

export function milkdropScene(): MilkdropScene | null {
  return scene;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The scene Milkdrop shows, or null while there is no Milkdrop on the screen. */
export function useMilkdropScene(): MilkdropScene | null {
  return useSyncExternalStore(subscribe, milkdropScene);
}

/** The picture takes the commands while it is there. */
export function setMilkdropSceneActor(next: ((command: MilkdropSceneCommand) => void) | null) {
  actor = next;
}

/** Another scene, or this one hidden and another: nothing without a picture. */
export function milkdropSceneCommand(command: MilkdropSceneCommand): void {
  actor?.(command);
}
