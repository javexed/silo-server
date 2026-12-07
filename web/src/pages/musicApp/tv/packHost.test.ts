import { afterEach, describe, expect, it } from "vitest";

import {
  hiddenSceneKey,
  hiddenScenesOfPack,
  packOfStyle,
  packSettingsOfStyle,
  setListedVisualizerPacks,
  withoutPackScenes,
  type VisualizerPack,
} from "@/lib/music/visualizerPacks";
import {
  isMusicTvVisualizerStyle,
  musicTvVisualizerStyleName,
  nextMusicTvVisualizerStyle,
} from "@/lib/music/tvSettings";
import { LATE_FRAME_COST_MS } from "./graphicsTier";
import { packOffered, packWatch, readPackMessage } from "./packHost";
import {
  awaitsPackList,
  coversTheView,
  drawnVisualizerStyle,
  giveUpPack,
  resetVisualizerSupport,
  styleOffered,
  visualizerStyles,
} from "./visualizerSupport";

const pack = (change: Partial<VisualizerPack>): VisualizerPack => ({
  id: "rays",
  name: "Rays",
  revision: "r1",
  needs: ["2d"],
  tier: "light",
  coversView: true,
  frameRate: 60,
  qualityLevels: 1,
  stereo: false,
  settings: [],
  frameUrl: "/api/v2/catalog/music-visualizer-packs/rays/frame",
  ...change,
});

afterEach(() => {
  setListedVisualizerPacks(null);
  resetVisualizerSupport();
});

describe("what a pack says", () => {
  const said = (data: Record<string, unknown>) => readPackMessage({ silo: "silo-vis/1", ...data });

  it("is read only in the protocol's name", () => {
    expect(readPackMessage({ type: "ready" })).toBeNull();
    expect(readPackMessage({ silo: "silo-vis/2", type: "ready" })).toBeNull();
    expect(readPackMessage("ready")).toBeNull();
    expect(readPackMessage(null)).toBeNull();
    expect(said({ type: "ready" })).toEqual({ type: "ready" });
    expect(said({ type: "hello", more: "ignored" })).toEqual({ type: "hello" });
    expect(said({ type: "navigate", url: "https://example.test/" })).toBeNull();
  });

  it("takes a drawn frame only with numbers, and no cost beyond a minute", () => {
    expect(said({ type: "drawn", frame: 3, cost: 1.5, measured: true })).toEqual({
      type: "drawn",
      frame: 3,
      cost: 1.5,
      measured: true,
    });
    expect(said({ type: "drawn", frame: 3, cost: 1e12 })).toMatchObject({
      cost: 60_000,
      measured: false,
    });
    expect(said({ type: "drawn", frame: "3", cost: 1 })).toBeNull();
    expect(said({ type: "drawn", frame: 3, cost: Number.NaN })).toBeNull();
    expect(said({ type: "drawn", frame: 3, cost: -1 })).toBeNull();
  });

  it("cuts what a pack calls itself and its failure to a length", () => {
    expect(said({ type: "error", message: "x".repeat(9000) })).toMatchObject({
      message: "x".repeat(500),
    });
    expect(said({ type: "error", message: { toString: () => "no" } })).toEqual({
      type: "error",
      message: "",
    });
    expect(said({ type: "scene", name: "y".repeat(200) })).toEqual({
      type: "scene",
      name: "y".repeat(80),
      canNext: true,
      key: null,
      canHide: false,
      announce: true,
    });
    expect(said({ type: "scene", name: null, canNext: false })).toEqual({
      type: "scene",
      name: null,
      canNext: false,
      key: null,
      canHide: false,
      announce: true,
    });
    expect(
      said({ type: "scene", name: "a", key: "k".repeat(300), canHide: true, announce: false }),
    ).toMatchObject({ key: "k".repeat(200), canHide: true, announce: false });
    expect(said({ type: "scene", name: 4 })).toBeNull();
  });
});

describe("which packs a screen is offered", () => {
  const all = { webgl2: true, full: true, webgpu: true };

  it("goes by the tier and by what the pack draws with", () => {
    expect(packOffered(pack({}), { webgl2: false, full: false, webgpu: false })).toBe(true);
    expect(packOffered(pack({ tier: "full" }), { ...all, full: false })).toBe(false);
    expect(packOffered(pack({ needs: ["webgl2"] }), { ...all, webgl2: false })).toBe(false);
    expect(packOffered(pack({ needs: ["webgl2", "webgpu"] }), { ...all, webgpu: false })).toBe(
      false,
    );
    expect(packOffered(pack({ tier: "full", needs: ["webgl2", "webgpu"] }), all)).toBe(true);
    // A need this app has not heard of is not one it has.
    expect(packOffered(pack({ needs: ["quantum" as "2d"] }), all)).toBe(false);
  });

  it("lists them after the app's own styles, and Bars, a pack now, where it was", () => {
    setListedVisualizerPacks([pack({ id: "bars", name: "Bars" }), pack({}), pack({ id: "zed" })]);
    const styles = visualizerStyles();
    expect(styles[0]).toBe("bars");
    expect(styles.slice(-2)).toEqual(["pack:rays", "pack:zed"]);
    expect(nextMusicTvVisualizerStyle("pack:zed", styles)).toBe("bars");
    expect(nextMusicTvVisualizerStyle(styles[styles.length - 3]!, styles)).toBe("pack:rays");
  });

  it("knows Bars before the server has listed anything, and waits for the list only for a pack's style", () => {
    expect(visualizerStyles()[0]).toBe("bars");
    expect(awaitsPackList("bars")).toBe(false);
    expect(awaitsPackList("aurora")).toBe(false);
    expect(awaitsPackList("pack:rays")).toBe(true);
    setListedVisualizerPacks([]);
    expect(awaitsPackList("pack:rays")).toBe(false);
  });

  it("names a pack's style by the pack, and has no name for one it does not know", () => {
    const t = (key: string) => key;
    setListedVisualizerPacks([pack({})]);
    expect(isMusicTvVisualizerStyle("pack:rays")).toBe(true);
    expect(isMusicTvVisualizerStyle("pack:Rays")).toBe(false);
    expect(isMusicTvVisualizerStyle("pack:../x")).toBe(false);
    expect(musicTvVisualizerStyleName("pack:rays", t)).toBe("Rays");
    expect(musicTvVisualizerStyleName("pack:gone", t)).toBeNull();
    expect(musicTvVisualizerStyleName("pack:gone", t, "Told by the screen")).toBe(
      "Told by the screen",
    );
    expect(musicTvVisualizerStyleName("bars", t)).toBe("web.music.tv.visualizerStyle.bars");
  });

  it("draws another style for a pack that is gone or given up: Aurora for a full one, else the first", () => {
    setListedVisualizerPacks([pack({}), pack({ id: "liquid", tier: "full", needs: ["webgl2"] })]);
    const light = ["bars", "aurora", "pack:rays"] as const;
    expect(drawnVisualizerStyle("pack:rays", light)).toBe("pack:rays");
    expect(drawnVisualizerStyle("pack:liquid", light)).toBe("aurora");
    expect(drawnVisualizerStyle("pack:gone", light)).toBe("bars");
    const means = { webgl2: true, full: true, webgpu: false };
    expect(styleOffered("pack:liquid", { ...means, failed: new Set<string>() })).toBe(true);
    expect(styleOffered("pack:liquid", { ...means, failed: new Set(["liquid"]) })).toBe(false);
    expect(styleOffered("pack:gone", { ...means, failed: new Set<string>() })).toBe(false);
    giveUpPack("rays");
    expect(visualizerStyles()).not.toContain("pack:rays");
  });

  it("draws the collage under a pack that leaves the view open, and not under one that covers it", () => {
    setListedVisualizerPacks([pack({}), pack({ id: "open", coversView: false })]);
    expect(coversTheView("bars")).toBe(false);
    expect(coversTheView("pack:rays")).toBe(true);
    expect(coversTheView("pack:open")).toBe(false);
  });
});

describe("the television's own styles as packs", () => {
  it("draws each by its pack, with the settings that make it that style", () => {
    const aurora = packOfStyle("lyric_video")!;
    expect(aurora.id).toBe("aurora");
    expect(packSettingsOfStyle(aurora, "lyric_video")).toEqual({ held: true });
    expect(packSettingsOfStyle(aurora, "aurora")).toEqual({ held: false });
    const milkdrop = packOfStyle("milkdrop_calm")!;
    expect(packOfStyle("milkdrop")).toBe(milkdrop);
    expect(packSettingsOfStyle(milkdrop, "milkdrop_calm")).toEqual({ set: "calm" });
    expect(packSettingsOfStyle(milkdrop, "milkdrop")).toEqual({ set: "wild" });
    expect(packOfStyle("particles_hd")?.id).toBe("particles-hd");
  });

  it("keeps Milkdrop's hidden scenes as they were kept before it was a pack, and an uploaded pack's apart", () => {
    const kept = ["milkdrop_calm:Flexi - mindblob mix", "milkdrop:a", "pack:rays:one"];
    expect(hiddenSceneKey("milkdrop", "milkdrop:b")).toBe("milkdrop:b");
    expect(hiddenSceneKey("rays", "two")).toBe("pack:rays:two");
    expect(hiddenScenesOfPack("milkdrop", kept)).toEqual(kept.slice(0, 2));
    expect(hiddenScenesOfPack("rays", kept)).toEqual(["one"]);
    expect(withoutPackScenes("milkdrop", kept)).toEqual(["pack:rays:one"]);
    expect(withoutPackScenes("rays", kept)).toEqual(kept.slice(0, 2));
  });
});

describe("the watch over a pack's frames", () => {
  /** A watch whose frames are late from the start, and what it asked and changed. */
  const watched = (levels: number) => {
    const asked: number[] = [];
    const changes: (number | null)[] = [];
    const watch = packWatch(
      levels,
      () => asked.push(asked.length),
      (level) => changes.push(level),
      () => true,
    );
    return { asked, changes, watch };
  };
  const quick = { cost: 1, measured: false };
  const slow = { cost: LATE_FRAME_COST_MS + 5, measured: true };

  it("asks the pack to measure a frame when frames come late, and waits for that frame", () => {
    const { asked, changes, watch } = watched(2);
    watch(0, quick);
    expect(asked).toHaveLength(1);
    watch(16, quick);
    watch(32, { cost: 99, measured: false });
    expect(changes).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it("steps the pack down a level for a frame that cost too much, and gives it up past the last", () => {
    const { asked, changes, watch } = watched(2);
    watch(0, quick);
    watch(16, slow);
    expect(changes).toEqual([1]);
    watch(32, quick);
    expect(asked).toHaveLength(2);
    watch(48, slow);
    expect(changes).toEqual([1, null]);
    watch(64, quick);
    watch(80, slow);
    expect(changes).toEqual([1, null]);
  });

  it("ends for a screen that asks for few frames: late, but each one cheap", () => {
    const { asked, changes, watch } = watched(3);
    watch(0, quick);
    watch(16, { cost: 2, measured: true });
    watch(32, quick);
    watch(48, slow);
    expect(changes).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it("stays quiet while the frames come in time", () => {
    const changes: (number | null)[] = [];
    const watch = packWatch(
      1,
      () => changes.push(-1),
      (level) => changes.push(level),
      () => false,
    );
    for (let frame = 0; frame < 200; frame++) watch(frame * 16.7, quick);
    expect(changes).toEqual([]);
  });
});
