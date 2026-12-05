import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canHideScene,
  hiddenScenesOf,
  milkdropScene,
  milkdropSceneCommand,
  MIN_SCENES,
  nextSceneTurn,
  sceneKey,
  setMilkdropScene,
  setMilkdropSceneActor,
  withSceneHidden,
} from "./milkdropScenes";

const NAMES = ["a", "b", "c", "d"];

describe("hidden scenes", () => {
  it("are kept by set and name: the same name of the other set is not hidden", () => {
    const kept = withSceneHidden([], "milkdrop", "b");
    expect(kept).toEqual([sceneKey("milkdrop", "b")]);
    expect([...hiddenScenesOf("milkdrop", NAMES, kept)]).toEqual(["b"]);
    expect([...hiddenScenesOf("milkdrop_calm", NAMES, kept)]).toEqual([]);
    // Hidden twice is hidden once.
    expect(withSceneHidden(kept, "milkdrop", "b")).toEqual(kept);
  });

  it("are passed over when the next scene is taken, around the order", () => {
    const order = ["c", "a", "d", "b"];
    const hidden = new Set(["a", "d"]);
    expect(nextSceneTurn(order, 0, new Set())).toBe(0);
    expect(nextSceneTurn(order, 1, hidden)).toBe(3);
    expect(nextSceneTurn(order, 4, hidden)).toBe(4);
    expect(nextSceneTurn(order, 5, hidden)).toBe(7);
    // A whole round shows the ones that are left, each once.
    const shown: string[] = [];
    let turn = 0;
    for (let i = 0; i < 4; i++) {
      turn = nextSceneTurn(order, turn, hidden);
      shown.push(order[turn % order.length]!);
      turn += 1;
    }
    expect(shown).toEqual(["c", "b", "c", "b"]);
    expect(nextSceneTurn(order, 2, new Set(order))).toBe(2);
  });

  it("stop at two: the third from last can be hidden, the last two cannot", () => {
    expect(MIN_SCENES).toBe(2);
    let kept: string[] = [];
    expect(canHideScene("milkdrop", NAMES, kept, "a")).toBe(true);
    kept = withSceneHidden(kept, "milkdrop", "a");
    expect(canHideScene("milkdrop", NAMES, kept, "b")).toBe(true);
    kept = withSceneHidden(kept, "milkdrop", "b");
    expect(canHideScene("milkdrop", NAMES, kept, "c")).toBe(false);
    expect(canHideScene("milkdrop", NAMES, kept, "d")).toBe(false);
    // The other set has all of its own to hide from.
    expect(canHideScene("milkdrop_calm", NAMES, kept, "c")).toBe(true);
    // One that is hidden, or is no scene of the set, is not there to hide.
    expect(canHideScene("milkdrop", NAMES, kept, "a")).toBe(false);
    expect(canHideScene("milkdrop", NAMES, [], "z")).toBe(false);
  });

  it("show all of a set that what is kept would leave with fewer than two", () => {
    const kept = ["a", "b", "c"].map((name) => sceneKey("milkdrop", name));
    expect(hiddenScenesOf("milkdrop", NAMES, kept).size).toBe(0);
    expect(hiddenScenesOf("milkdrop", NAMES, kept.slice(0, 2)).size).toBe(2);
    // Names that are no scene of the set any more count for nothing.
    expect(hiddenScenesOf("milkdrop", NAMES, [sceneKey("milkdrop", "gone")]).size).toBe(0);
  });

  it("are all shown again when nothing is kept", () => {
    const kept = withSceneHidden(withSceneHidden([], "milkdrop", "a"), "milkdrop", "b");
    expect(hiddenScenesOf("milkdrop", NAMES, kept).size).toBe(2);
    expect(hiddenScenesOf("milkdrop", NAMES, []).size).toBe(0);
    expect(canHideScene("milkdrop", NAMES, [], "c")).toBe(true);
    expect(nextSceneTurn(NAMES, 0, hiddenScenesOf("milkdrop", NAMES, []))).toBe(0);
  });
});

describe("the scene on the screen", () => {
  afterEach(() => {
    setMilkdropScene(null);
    setMilkdropSceneActor(null);
  });

  it("is what the picture said last, and nothing once the picture is gone", () => {
    expect(milkdropScene()).toBeNull();
    const scene = { set: "milkdrop", name: "a", title: "A", canHide: true, asked: 0 } as const;
    setMilkdropScene(scene);
    expect(milkdropScene()).toBe(scene);
    // The same said again changes nothing; another asking does.
    setMilkdropScene({ ...scene });
    expect(milkdropScene()).toBe(scene);
    setMilkdropScene({ ...scene, asked: 5 });
    expect(milkdropScene()?.asked).toBe(5);
    setMilkdropScene(null);
    expect(milkdropScene()).toBeNull();
  });

  it("gets its commands while there is a picture, and none are kept for later", () => {
    milkdropSceneCommand("next");
    const actor = vi.fn();
    setMilkdropSceneActor(actor);
    milkdropSceneCommand("next");
    milkdropSceneCommand("hide");
    expect(actor.mock.calls).toEqual([["next"], ["hide"]]);
    setMilkdropSceneActor(null);
    milkdropSceneCommand("hide");
    expect(actor).toHaveBeenCalledTimes(2);
  });
});
