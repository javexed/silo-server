import { useSyncExternalStore } from "react";

// The television's visualizer packs: pictures that are not part of the app
// but documents of their own, each drawn in a sandboxed frame and told of the
// music in messages (docs/architecture/music-visualizer-packs.md). Some ship
// with the server and others an administrator uploads; the television treats
// them alike.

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

/**
 * The styles that were part of the app and are packs now. They keep the name
 * televisions and remotes know them by. Their packs ship with the server the
 * app comes from, so the app may know this much of them before the list of
 * packs has come: the style a television opens with is there at once.
 */
const PORTED: Record<string, VisualizerPack> = {
  bars: {
    id: "bars",
    name: "Bars",
    revision: "",
    needs: ["2d"],
    tier: "light",
    coversView: false,
    frameRate: 30,
    qualityLevels: 1,
    stereo: false,
    settings: [],
    frameUrl: visualizerPackFrameUrl("bars"),
  },
};

/** The id of the pack that draws a style, or null for a style the app draws itself. */
export function packIdOfStyle(style: string): string | null {
  if (style in PORTED) return style;
  return isVisualizerPackStyle(style) ? style.slice(5) : null;
}

/** The style a pack is chosen by. */
export function styleOfPack(id: string): string {
  return id in PORTED ? id : `pack:${id}`;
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

/** The pack that draws a style: the server's word on it, or what the app knows of a ported style. */
export function packOfStyle(style: string): VisualizerPack | null {
  const id = packIdOfStyle(style);
  if (id === null) return null;
  return listed?.find((pack) => pack.id === id) ?? PORTED[id] ?? null;
}

/** The styles of the listed packs that were never part of the app, in the server's order. */
export function listedPackStyles(): VisualizerPackStyle[] {
  return (listed ?? [])
    .filter((pack) => !(pack.id in PORTED) && isVisualizerPackStyle(`pack:${pack.id}`))
    .map((pack) => `pack:${pack.id}` as VisualizerPackStyle);
}

/** The values a pack starts with: its settings' defaults. */
export function packSettingDefaults(
  pack: VisualizerPack,
): Record<string, boolean | number | string> {
  return Object.fromEntries(pack.settings.map((setting) => [setting.key, setting.default]));
}

// A pack may have scenes of its own and say which one shows, as Milkdrop
// does: the television names it, and offers the next one, there and on the
// remote.

export interface VisualizerPackScene {
  /** As the pack names it. */
  name: string;
  /** Whether the pack has another scene to go to. */
  canNext: boolean;
}

let scene: VisualizerPackScene | null = null;
let sceneActor: ((action: "next") => void) | null = null;
const sceneListeners = new Set<() => void>();

/** The scene of the pack that is drawn; null when it has none, and when no pack is drawn. */
export function visualizerPackScene(): VisualizerPackScene | null {
  return scene;
}

export function setVisualizerPackScene(next: VisualizerPackScene | null): void {
  if (scene?.name === next?.name && scene?.canNext === next?.canNext) return;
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
export function setVisualizerPackSceneActor(next: ((action: "next") => void) | null): void {
  sceneActor = next;
}

/** Tells the pack that is drawn to go to its next scene. */
export function visualizerPackSceneCommand(action: "next"): void {
  sceneActor?.(action);
}
