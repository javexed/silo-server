import { useSyncExternalStore } from "react";

// The television's visualizer packs: pictures that are not part of the app
// but documents of their own, each drawn in a sandboxed frame and told of the
// music in messages (docs/architecture/music-visualizer-packs.md). Every
// style of the television is one. Some ship with the server and others an
// administrator uploads; the television treats them alike.

/** The pack format and the protocol's name, in every manifest and every message. */
export const VISUALIZER_PACK_PROTOCOL = "silo-vis/1";

export type VisualizerPackNeed = "2d" | "webgl2" | "webgpu";

/** A value of a pack's setting: a boolean, a number or the value of an option, by its type. */
export type VisualizerPackValue = boolean | number | string;
export type VisualizerPackValues = Record<string, VisualizerPackValue>;

export interface VisualizerPackSetting {
  key: string;
  type: "boolean" | "number" | "select";
  label: string;
  default: boolean | number | string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
}

/** What a television knows of a pack. */
export interface VisualizerPack {
  id: string;
  /** In the pack's own language: a pack's name is not translated. */
  name: string;
  /** Changes when the pack's document does. */
  revision: string;
  needs: readonly VisualizerPackNeed[];
  tier: "light" | "full";
  /** Paints the whole view; otherwise it is drawn over the collage of covers. */
  coversView: boolean;
  frameRate: 30 | 60;
  qualityLevels: number;
  /** Asks for each channel's own spectrum. */
  stereo: boolean;
  settings: readonly VisualizerPackSetting[];
  frameUrl: string;
}

/** Where a pack's document is served. */
export function visualizerPackFrameUrl(id: string): string {
  return `/api/v2/catalog/music-visualizer-packs/${id}/frame`;
}

/** A style that is a pack is named by the pack's id. */
export type VisualizerPackStyle = `pack:${string}`;

const PACK_STYLE = /^pack:[a-z0-9]+(-[a-z0-9]+)*$/;

export function isVisualizerPackStyle(value: unknown): value is VisualizerPackStyle {
  return typeof value === "string" && value.length <= 45 && PACK_STYLE.test(value);
}

/** A pack that ships with the server, as the app knows it before the server's list has come. */
function shipped(
  id: string,
  name: string,
  pack: Partial<Omit<VisualizerPack, "id" | "name" | "frameUrl" | "revision">>,
): VisualizerPack {
  return {
    id,
    name,
    revision: "",
    needs: ["2d"],
    tier: "light",
    coversView: false,
    frameRate: 30,
    qualityLevels: 1,
    stereo: false,
    settings: [],
    frameUrl: visualizerPackFrameUrl(id),
    ...pack,
  };
}

/**
 * The packs that ship with the server and draw the app's own styles. Their
 * manifests are in internal/visualizerpacks/builtin; the app comes from the
 * same server, so it may know this much of them before the list of packs has
 * come, and the style a television opens with is drawn at once.
 */
const SHIPPED: Record<string, VisualizerPack> = {
  bars: shipped("bars", "Bars", {
    settings: [
      { key: "bars", type: "number", label: "Bars", default: 48, min: 16, max: 96, step: 8 },
      { key: "cover_colors", type: "boolean", label: "Cover colours", default: false },
    ],
  }),
  ring: shipped("ring", "Ring", {}),
  waveform: shipped("waveform", "Waveform", {}),
  pulse: shipped("pulse", "Pulse and glow", {}),
  particles: shipped("particles", "Particles", {}),
  aurora: shipped("aurora", "Aurora", {
    coversView: true,
    settings: [{ key: "held", type: "boolean", label: "Held back, behind words", default: false }],
  }),
  fluid: shipped("fluid", "Fluid", {
    needs: ["webgl2"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
  }),
  "particles-hd": shipped("particles-hd", "Particles HD", {
    needs: ["webgpu"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
  }),
  flythrough: shipped("flythrough", "Flythrough", {
    needs: ["webgl2"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
  }),
  "spectral-range": shipped("spectral-range", "Spectral Range", {
    needs: ["webgl2"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
    stereo: true,
  }),
  pool: shipped("pool", "Pool", {
    needs: ["webgl2"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
    stereo: true,
  }),
  physarum: shipped("physarum", "Physarum", {
    needs: ["webgpu"],
    tier: "full",
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
    stereo: true,
  }),
  milkdrop: shipped("milkdrop", "Milkdrop", {
    needs: ["webgl2"],
    coversView: true,
    frameRate: 60,
    qualityLevels: 3,
    stereo: true,
    settings: [
      {
        key: "set",
        type: "select",
        label: "Presets",
        default: "wild",
        options: [
          { value: "wild", label: "Wild" },
          { value: "calm", label: "Calm" },
        ],
      },
    ],
  }),
};

/**
 * The app's styles, each the pack that draws it and the values of the
 * pack's settings it is drawn with. They keep the names televisions and
 * remotes know them by, and kept settings hold. Aurora draws the lyric
 * video's picture, held back; Milkdrop's two styles are one pack with two
 * sets of presets, and going from one to the other blends.
 */
const STYLE_PACKS: Record<string, { id: string; settings?: Record<string, boolean | string> }> = {
  bars: { id: "bars" },
  ring: { id: "ring" },
  waveform: { id: "waveform" },
  pulse: { id: "pulse" },
  particles: { id: "particles" },
  aurora: { id: "aurora" },
  fluid: { id: "fluid" },
  particles_hd: { id: "particles-hd" },
  flythrough: { id: "flythrough" },
  spectral_range: { id: "spectral-range" },
  pool: { id: "pool" },
  physarum: { id: "physarum" },
  lyric_video: { id: "aurora", settings: { held: true } },
  milkdrop_calm: { id: "milkdrop", settings: { set: "calm" } },
  milkdrop: { id: "milkdrop", settings: { set: "wild" } },
};

/** The id of the pack that draws a style; null for one that is no style. */
export function packIdOfStyle(style: string): string | null {
  if (Object.hasOwn(STYLE_PACKS, style)) return STYLE_PACKS[style]!.id;
  return isVisualizerPackStyle(style) ? style.slice(5) : null;
}

/** Whether a pack ships with the server and draws a style of the app's own. */
export function isShippedPack(id: string): boolean {
  return Object.hasOwn(SHIPPED, id);
}

// The packs the server listed. One list for the page, kept by whoever asks
// the server (useVisualizerPackList in the television's page).
let listed: readonly VisualizerPack[] | null = null;
const listeners = new Set<() => void>();

/** The packs the server listed; null until it has. */
export function listedVisualizerPacks(): readonly VisualizerPack[] | null {
  return listed;
}

export function setListedVisualizerPacks(packs: readonly VisualizerPack[] | null): void {
  listed = packs;
  for (const listener of listeners) listener();
}

export function subscribeVisualizerPacks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useListedVisualizerPacks(): readonly VisualizerPack[] | null {
  return useSyncExternalStore(subscribeVisualizerPacks, listedVisualizerPacks);
}

/** The pack that draws a style: the server's word on it, or what the app knows of a pack that ships. */
export function packOfStyle(style: string): VisualizerPack | null {
  const id = packIdOfStyle(style);
  return id === null ? null : visualizerPackById(id);
}

/** The styles of the listed packs that are not the app's own, in the server's order. */
export function listedPackStyles(): VisualizerPackStyle[] {
  return (listed ?? [])
    .filter((pack) => !isShippedPack(pack.id) && isVisualizerPackStyle(`pack:${pack.id}`))
    .map((pack) => `pack:${pack.id}` as VisualizerPackStyle);
}

/** A pack by its id: the server's word on it, or what the app knows of one that ships. */
export function visualizerPackById(id: string): VisualizerPack | null {
  return listed?.find((pack) => pack.id === id) ?? (isShippedPack(id) ? SHIPPED[id]! : null);
}

/**
 * A value for a setting as the pack's manifest allows it: a number within
 * its bounds and on its steps (counted from `min`), a boolean, or the value
 * of one of the options; null for anything else, as a value kept for a
 * setting whose type the pack has changed since.
 */
export function packSettingValue(
  setting: VisualizerPackSetting,
  value: unknown,
): VisualizerPackValue | null {
  if (value === setting.default) return setting.default;
  switch (setting.type) {
    case "boolean":
      return typeof value === "boolean" ? value : null;
    case "select":
      return typeof value === "string" && (setting.options ?? []).some((o) => o.value === value)
        ? value
        : null;
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      const min = setting.min ?? Number.NEGATIVE_INFINITY;
      const max = setting.max ?? Number.POSITIVE_INFINITY;
      let number = Math.min(max, Math.max(min, value));
      const step = setting.step;
      if (step !== undefined && step > 0 && Number.isFinite(min)) {
        number = min + Math.round((number - min) / step) * step;
        if (number > max) number -= step;
        // Steps of a tenth add up to 0.30000000000000004.
        number = Number.parseFloat(number.toPrecision(12));
      }
      return number;
    }
  }
  return null;
}

/** The keys of a pack's settings that an app's style sets: the style is chosen, not they. */
function styleKeys(packId: string): Set<string> {
  const keys = new Set<string>();
  for (const own of Object.values(STYLE_PACKS)) {
    if (own.id === packId) for (const key of Object.keys(own.settings ?? {})) keys.add(key);
  }
  return keys;
}

/**
 * The settings of a pack that a viewer may change: all of them, but for a
 * pack that ships the ones the app's styles set (Milkdrop's set of presets
 * is its two styles, Aurora held back the lyric video).
 */
export function adjustablePackSettings(pack: VisualizerPack): VisualizerPackSetting[] {
  const fixed = styleKeys(pack.id);
  return pack.settings.filter((setting) => !fixed.has(setting.key));
}

/**
 * The values set by hand among `kept` that the pack takes as it is now: for
 * a setting it still has, of the same type, within its bounds. Keys it no
 * longer has are left out, so a pack replaced by another version keeps the
 * values of the settings the two have alike.
 */
export function keptPackSettings(pack: VisualizerPack, kept: unknown): VisualizerPackValues {
  const values: VisualizerPackValues = {};
  if (typeof kept !== "object" || kept === null) return values;
  const record = kept as Record<string, unknown>;
  for (const setting of adjustablePackSettings(pack)) {
    if (!Object.hasOwn(record, setting.key)) continue;
    const value = packSettingValue(setting, record[setting.key]);
    if (value !== null) values[setting.key] = value;
  }
  return values;
}

/**
 * The values a pack draws a style with: its settings' defaults, those set
 * by hand on this screen (`kept`, checked against the manifest), and for a
 * style of the app's own the values that make it that style.
 */
export function packSettingsOfStyle(
  pack: VisualizerPack,
  style: string,
  kept?: unknown,
): VisualizerPackValues {
  const values: VisualizerPackValues = Object.fromEntries(
    pack.settings.map((setting) => [setting.key, setting.default]),
  );
  Object.assign(values, keptPackSettings(pack, kept));
  const own = Object.hasOwn(STYLE_PACKS, style) ? STYLE_PACKS[style]! : null;
  if (own?.id === pack.id) {
    for (const [key, value] of Object.entries(own.settings ?? {})) {
      if (key in values) values[key] = value;
    }
  }
  return values;
}

// A pack may have scenes of its own and say which one shows, as Milkdrop
// does: the television names it, and offers the next one, there and on the
// remote. A pack that gives its scenes keys may have them hidden on this
// television for good: the television keeps the keys (tvSettings.ts) and
// tells the pack which are hidden.

export interface VisualizerPackScene {
  /** The pack that shows it. */
  pack: string;
  /** As the pack names it. */
  name: string;
  /** Whether the pack has another scene to go to. */
  canNext: boolean;
  /** What the scene is hidden by; null for a pack that hides none. */
  key: string | null;
  /** Whether it can be hidden now; null for a pack that hides none. */
  canHide: boolean | null;
  /** Goes up each time the name is to be shown on the screen. */
  announced: number;
}

export type VisualizerPackSceneAction = "next" | "hide";

let scene: VisualizerPackScene | null = null;
let sceneActor: ((action: VisualizerPackSceneAction) => void) | null = null;
const sceneListeners = new Set<() => void>();

/** The scene of the pack that is drawn; null when it has none, and when no pack is drawn. */
export function visualizerPackScene(): VisualizerPackScene | null {
  return scene;
}

export function setVisualizerPackScene(next: VisualizerPackScene | null): void {
  if (
    scene === next ||
    (scene !== null &&
      next !== null &&
      scene.pack === next.pack &&
      scene.name === next.name &&
      scene.canNext === next.canNext &&
      scene.key === next.key &&
      scene.canHide === next.canHide &&
      scene.announced === next.announced)
  ) {
    return;
  }
  scene = next;
  for (const listener of sceneListeners) listener();
}

export function useVisualizerPackScene(): VisualizerPackScene | null {
  return useSyncExternalStore((listener) => {
    sceneListeners.add(listener);
    return () => sceneListeners.delete(listener);
  }, visualizerPackScene);
}

/** The frame that draws a pack takes the scene commands while it is there. */
export function setVisualizerPackSceneActor(
  next: ((action: VisualizerPackSceneAction) => void) | null,
): void {
  sceneActor = next;
}

/** Tells the pack that is drawn to go to its next scene, or to hide this one and go on. */
export function visualizerPackSceneCommand(action: VisualizerPackSceneAction): void {
  sceneActor?.(action);
}

/** Hidden scenes of packs that were uploaded are kept under this, the pack's id, and a colon. */
const UPLOADED_SCENES = "pack:";

/**
 * What a scene of a pack is kept by among this television's hidden scenes:
 * the pack's key, under the pack's id for an uploaded pack. Milkdrop's keys
 * name the set and the preset, as they were kept before it was a pack.
 */
export function hiddenSceneKey(packId: string, key: string): string {
  return isShippedPack(packId) ? key : `${UPLOADED_SCENES}${packId}:${key}`;
}

/** The keys of a pack's scenes among this television's hidden scenes, as the pack gave them. */
export function hiddenScenesOfPack(packId: string, kept: readonly string[]): string[] {
  if (isShippedPack(packId)) return kept.filter((key) => !key.startsWith(UPLOADED_SCENES));
  const prefix = `${UPLOADED_SCENES}${packId}:`;
  return kept.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

/** The hidden scenes kept without a pack's. */
export function withoutPackScenes(packId: string, kept: readonly string[]): string[] {
  const of = new Set(hiddenScenesOfPack(packId, kept).map((key) => hiddenSceneKey(packId, key)));
  return kept.filter((key) => !of.has(key));
}
