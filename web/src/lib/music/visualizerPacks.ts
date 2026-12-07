import { useSyncExternalStore } from "react";

// The television's visualizer packs: pictures that are not part of the app
// but documents of their own, each drawn in a sandboxed frame and told of the
// music in messages (docs/architecture/music-visualizer-packs.md). Every
// style of the television is one. Some ship with the server and others an
// administrator uploads; the television treats them alike.

/** The pack format and the protocol's name, in every manifest and every message. */
export const VISUALIZER_PACK_PROTOCOL = "silo-vis/1";

export type VisualizerPackNeed = "2d" | "webgl2" | "webgpu";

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
  bars: shipped("bars", "Bars", {}),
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
  if (id === null) return null;
  return listed?.find((pack) => pack.id === id) ?? (isShippedPack(id) ? SHIPPED[id]! : null);
}

/** The styles of the listed packs that are not the app's own, in the server's order. */
export function listedPackStyles(): VisualizerPackStyle[] {
  return (listed ?? [])
    .filter((pack) => !isShippedPack(pack.id) && isVisualizerPackStyle(`pack:${pack.id}`))
    .map((pack) => `pack:${pack.id}` as VisualizerPackStyle);
}

/**
 * The values a pack draws a style with: its settings' defaults, and for a
 * style of the app's own the values that make it that style.
 */
export function packSettingsOfStyle(
  pack: VisualizerPack,
  style: string,
): Record<string, boolean | number | string> {
  const values: Record<string, boolean | number | string> = Object.fromEntries(
    pack.settings.map((setting) => [setting.key, setting.default]),
  );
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
