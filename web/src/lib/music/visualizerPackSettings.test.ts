import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { storage } from "@/utils/storage";
import { musicTvSettings, resetMusicTvPackSettings, setMusicTvPackSetting } from "./tvSettings";
import {
  adjustablePackSettings,
  keptPackSettings,
  packOfStyle,
  packSettingsOfStyle,
  packSettingValue,
  setListedVisualizerPacks,
  visualizerPackById,
  type VisualizerPack,
  type VisualizerPackSetting,
} from "./visualizerPacks";

const COUNT: VisualizerPackSetting = {
  key: "count",
  type: "number",
  label: "Count",
  default: 64,
  min: 16,
  max: 256,
  step: 16,
};
const TRAILS: VisualizerPackSetting = {
  key: "trails",
  type: "boolean",
  label: "Trails",
  default: true,
};
const SHAPE: VisualizerPackSetting = {
  key: "shape",
  type: "select",
  label: "Shape",
  default: "dots",
  options: [
    { value: "dots", label: "Dots" },
    { value: "lines", label: "Lines" },
  ],
};

const pack = (settings: VisualizerPackSetting[], revision = "r1"): VisualizerPack => ({
  id: "orbs",
  name: "Orbs",
  revision,
  needs: ["2d"],
  tier: "light",
  coversView: true,
  frameRate: 60,
  qualityLevels: 1,
  stereo: false,
  settings,
  frameUrl: "/api/v2/catalog/music-visualizer-packs/orbs/frame",
});

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  setListedVisualizerPacks(null);
  localStorage.clear();
});

describe("a pack's setting", () => {
  it("takes a number within its bounds, on its steps from min", () => {
    expect(packSettingValue(COUNT, 100)).toBe(96);
    expect(packSettingValue(COUNT, 1000)).toBe(256);
    expect(packSettingValue(COUNT, -5)).toBe(16);
    expect(packSettingValue(COUNT, 64)).toBe(64);
    expect(packSettingValue(COUNT, Number.NaN)).toBeNull();
    expect(packSettingValue(COUNT, "64")).toBeNull();
    const tenths = { ...COUNT, default: 0.5, min: 0, max: 1, step: 0.1 };
    expect(packSettingValue(tenths, 0.3)).toBe(0.3);
    // The last step that fits: a range that steps do not divide stops below max.
    expect(packSettingValue({ ...COUNT, max: 250 }, 250)).toBe(240);
    // Without a step, any number within the bounds.
    expect(packSettingValue({ ...COUNT, step: undefined }, 100.5)).toBe(100.5);
  });

  it("takes a boolean for a boolean and an option's value for a select, and nothing else", () => {
    expect(packSettingValue(TRAILS, false)).toBe(false);
    expect(packSettingValue(TRAILS, "false")).toBeNull();
    expect(packSettingValue(SHAPE, "lines")).toBe("lines");
    expect(packSettingValue(SHAPE, "stars")).toBeNull();
    expect(packSettingValue(SHAPE, 1)).toBeNull();
  });

  it("is the default where nothing valid was kept, and unknown keys are left out", () => {
    const orbs = pack([COUNT, TRAILS, SHAPE]);
    expect(packSettingsOfStyle(orbs, "pack:orbs")).toEqual({
      count: 64,
      trails: true,
      shape: "dots",
    });
    const kept = { count: 130, trails: "yes", shape: "lines", gone: 1 };
    expect(keptPackSettings(orbs, kept)).toEqual({ count: 128, shape: "lines" });
    expect(packSettingsOfStyle(orbs, "pack:orbs", kept)).toEqual({
      count: 128,
      trails: true,
      shape: "lines",
    });
    expect(keptPackSettings(orbs, null)).toEqual({});
    expect(keptPackSettings(orbs, "count")).toEqual({});
  });

  it("is kept across a new version where the key and type are alike, within the new bounds", () => {
    const before = pack([COUNT, TRAILS, SHAPE], "r1");
    const kept = keptPackSettings(before, { count: 240, trails: false, shape: "lines" });
    // Version 2: count goes to 128 at most, trails became a select, shape lost "lines".
    const after = pack(
      [
        { ...COUNT, max: 128 },
        { ...SHAPE, key: "trails", default: "dots" },
        { ...SHAPE, options: [SHAPE.options![0]!, { value: "rings", label: "Rings" }] },
      ],
      "r2",
    );
    expect(packSettingsOfStyle(after, "pack:orbs", kept)).toEqual({
      count: 128,
      trails: "dots",
      shape: "dots",
    });
  });

  it("is not the viewer's where a style of the app's own sets it", () => {
    const milkdrop = packOfStyle("milkdrop")!;
    const aurora = packOfStyle("aurora")!;
    expect(adjustablePackSettings(milkdrop)).toEqual([]);
    expect(adjustablePackSettings(aurora)).toEqual([]);
    expect(packSettingsOfStyle(milkdrop, "milkdrop_calm", { set: "wild" })).toEqual({
      set: "calm",
    });
    const bars = packOfStyle("bars")!;
    expect(adjustablePackSettings(bars).map((setting) => setting.key)).toEqual([
      "bars",
      "cover_colors",
    ]);
  });
});

describe("pack settings kept on a screen", () => {
  it("are set as the manifest allows, refused otherwise, and forgotten on reset", () => {
    const orbs = pack([COUNT, TRAILS, SHAPE]);
    expect(setMusicTvPackSetting(orbs, "count", 1000)).toBe(true);
    expect(setMusicTvPackSetting(orbs, "shape", "stars")).toBe(false);
    expect(setMusicTvPackSetting(orbs, "nope", 1)).toBe(false);
    expect(setMusicTvPackSetting(orbs, "trails", false)).toBe(true);
    expect(musicTvSettings().packSettings).toEqual({ orbs: { count: 256, trails: false } });
    expect(setMusicTvPackSetting(packOfStyle("milkdrop")!, "set", "calm")).toBe(false);
    resetMusicTvPackSettings("orbs");
    expect(musicTvSettings().packSettings).toEqual({});
  });

  it("are read from settings kept before there were any, and what has no shape is dropped", () => {
    storage.set(storage.KEYS.MUSIC_TV_SETTINGS, JSON.stringify({ visualizerStyle: "ring" }));
    expect(musicTvSettings().packSettings).toEqual({});
    storage.set(
      storage.KEYS.MUSIC_TV_SETTINGS,
      JSON.stringify({
        packSettings: {
          orbs: { count: 32, Bad: 1, nested: { a: 1 }, text: "x".repeat(40) },
          "Not an id": { count: 1 },
          empty: {},
          list: [1, 2],
        },
      }),
    );
    expect(musicTvSettings().packSettings).toEqual({ orbs: { count: 32 } });
  });
});

describe("the packs that ship", () => {
  it("are known to the app with the settings their manifests declare", () => {
    const builtin = path.resolve(__dirname, "../../../../internal/visualizerpacks/builtin");
    for (const id of readdirSync(builtin)) {
      const manifest = JSON.parse(
        readFileSync(path.join(builtin, id, "manifest.json"), "utf8"),
      ) as { settings?: unknown[] };
      const known = visualizerPackById(id);
      if (!known) continue;
      expect([id, known.settings]).toEqual([id, manifest.settings ?? []]);
    }
  });
});
