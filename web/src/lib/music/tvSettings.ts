import { useSyncExternalStore } from "react";

import type { MessageKey } from "@/i18n";
import { storage } from "@/utils/storage";
import {
  adjustablePackSettings,
  isVisualizerPackStyle,
  keptPackSettings,
  packSettingValue,
  packOfStyle,
  type VisualizerPack,
  type VisualizerPackStyle,
  type VisualizerPackValue,
  type VisualizerPackValues,
} from "./visualizerPacks";

// How this browser's television page behaves: kept here, since a television
// is a place, not a profile.

/**
 * The ways the ambient view draws the sound that the app has names for, in
 * the order the Style button goes through them. Each is drawn by a visualizer
 * pack that ships with the server (visualizerPacks.ts) and keeps its name
 * here; the packs that were never part of the app come after these, as
 * `pack:` and the pack's id.
 */
export const MUSIC_TV_VISUALIZER_STYLES = [
  "bars",
  "ring",
  "waveform",
  "pulse",
  "particles",
  "aurora",
  // These six only where the graphics card can draw them (graphicsTier.ts),
  // and Particles HD and Physarum only where the browser has WebGPU on that card.
  "fluid",
  "particles_hd",
  "flythrough",
  "spectral_range",
  "pool",
  "physarum",
  "lyric_video",
  "milkdrop_calm",
  // The wild presets: the Milkdrop there was before there were two, under the name kept then.
  "milkdrop",
] as const;
export type MusicTvNamedStyle = (typeof MUSIC_TV_VISUALIZER_STYLES)[number];
export type MusicTvVisualizerStyle = MusicTvNamedStyle | VisualizerPackStyle;

export const MUSIC_TV_VISUALIZER_STYLE_LABELS: Record<MusicTvNamedStyle, MessageKey> = {
  bars: "web.music.tv.visualizerStyle.bars",
  ring: "web.music.tv.visualizerStyle.ring",
  waveform: "web.music.tv.visualizerStyle.waveform",
  pulse: "web.music.tv.visualizerStyle.pulse",
  particles: "web.music.tv.visualizerStyle.particles",
  aurora: "web.music.tv.visualizerStyle.aurora",
  fluid: "web.music.tv.visualizerStyle.fluid",
  particles_hd: "web.music.tv.visualizerStyle.particlesHd",
  flythrough: "web.music.tv.visualizerStyle.flythrough",
  spectral_range: "web.music.tv.visualizerStyle.spectralRange",
  pool: "web.music.tv.visualizerStyle.pool",
  physarum: "web.music.tv.visualizerStyle.physarum",
  lyric_video: "web.music.tv.visualizerStyle.lyricVideo",
  milkdrop_calm: "web.music.tv.visualizerStyle.milkdropCalm",
  milkdrop: "web.music.tv.visualizerStyle.milkdropWild",
};

/**
 * What a style is called: the app's word for one of its own, and for a
 * pack's the name the pack gives itself, which is `packName` where that is
 * known from elsewhere (a screen's report) and the listed pack's otherwise.
 * Null for a style nobody here has a name for.
 */
export function musicTvVisualizerStyleName(
  style: string,
  t: (key: MessageKey) => string,
  packName?: string | null,
): string | null {
  if (isMusicTvNamedStyle(style)) return t(MUSIC_TV_VISUALIZER_STYLE_LABELS[style]);
  return packName || packOfStyle(style)?.name || null;
}

/** Whether the app has a name of its own for a style. */
export function isMusicTvNamedStyle(value: unknown): value is MusicTvNamedStyle {
  return MUSIC_TV_VISUALIZER_STYLES.includes(value as MusicTvNamedStyle);
}

/** A style the app names, or a pack's: whether that pack is there is another question. */
export function isMusicTvVisualizerStyle(value: unknown): value is MusicTvVisualizerStyle {
  return isMusicTvNamedStyle(value) || isVisualizerPackStyle(value);
}

/**
 * The style after `style` among `available`, which is in the order above
 * with the packs' styles after it; around at the end. A style that is in
 * neither, as a removed pack's, is followed by the first.
 */
export function nextMusicTvVisualizerStyle(
  style: MusicTvVisualizerStyle,
  available: readonly MusicTvVisualizerStyle[] = MUSIC_TV_VISUALIZER_STYLES,
): MusicTvVisualizerStyle {
  if (available.length === 0) return style;
  const order: readonly MusicTvVisualizerStyle[] = [
    ...MUSIC_TV_VISUALIZER_STYLES,
    ...available.filter((candidate) => !isMusicTvNamedStyle(candidate)),
  ];
  const from = order.indexOf(style);
  if (from < 0) return available[0]!;
  return available.find((candidate) => order.indexOf(candidate) > from) ?? available[0]!;
}

/**
 * How much this screen's graphics card is asked for: what it was measured to
 * manage, or the light styles alone, or the full ones whatever was measured.
 */
export const MUSIC_TV_GRAPHICS = ["auto", "light", "full"] as const;
export type MusicTvGraphics = (typeof MUSIC_TV_GRAPHICS)[number];

export const MUSIC_TV_GRAPHICS_LABELS: Record<MusicTvGraphics, MessageKey> = {
  auto: "web.music.tv.graphicsAuto",
  light: "web.music.tv.graphicsLight",
  full: "web.music.tv.graphicsFull",
};

export interface MusicTvSettings {
  /** Draw the sound in the ambient view, where the browser can. */
  visualizer: boolean;
  /** How it is drawn. Settings kept before there was a choice have none: bars, as they were. */
  visualizerStyle: MusicTvVisualizerStyle;
  /** Show the line being sung over the ambient view, for a track with synced lyrics. */
  lyricsOverlay: boolean;
  /**
   * Visualizer packs' scenes hidden here, by the keys the packs give them
   * (visualizerPacks.ts): Milkdrop's by set and preset name, as before it was a pack.
   */
  hiddenScenes: readonly string[];
  /** The graphics asked for by hand; settings kept before there was a choice have none: auto. */
  graphics: MusicTvGraphics;
  /** Go to the ambient view after a while without a key on now playing. */
  ambientWhenIdle: boolean;
  /** What the profile's other devices call this screen; "" for the name guessed from the browser. */
  name: string;
  /**
   * Visualizer packs' settings changed by hand here, by pack id and setting
   * key. Checked against the pack's manifest where they are used
   * (keptPackSettings): a value the pack no longer takes is passed over, and
   * the defaults stand for the rest. Settings kept before there was this have none.
   */
  packSettings: Readonly<Record<string, VisualizerPackValues>>;
}

/** More hidden scenes than there could be presets are not kept. */
const MAX_HIDDEN_SCENES = 200;
/** Settings of more packs than a server has (64 uploaded, and the ones that ship) are not kept. */
const MAX_PACKS_SET = 96;
/** A manifest has 16 settings at most. */
const MAX_SETTINGS_SET = 16;
const PACK_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SETTING_KEY = /^[a-z][a-z0-9_]{0,31}$/;

function isKeptValue(value: unknown): value is VisualizerPackValue {
  return (
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    (typeof value === "string" && value.length <= 32)
  );
}

/** The kept pack settings that have their shape; what is not is dropped. */
function readPackSettings(raw: unknown): Record<string, VisualizerPackValues> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, VisualizerPackValues> = {};
  for (const [id, values] of Object.entries(raw as Record<string, unknown>).slice(
    0,
    MAX_PACKS_SET,
  )) {
    if (id.length > 40 || !PACK_ID.test(id)) continue;
    if (typeof values !== "object" || values === null || Array.isArray(values)) continue;
    const kept = Object.entries(values as Record<string, unknown>)
      .filter(
        (entry): entry is [string, VisualizerPackValue] =>
          SETTING_KEY.test(entry[0]) && isKeptValue(entry[1]),
      )
      .slice(0, MAX_SETTINGS_SET);
    if (kept.length > 0) out[id] = Object.fromEntries(kept);
  }
  return out;
}

const DEFAULTS: MusicTvSettings = {
  visualizer: true,
  visualizerStyle: "bars",
  lyricsOverlay: false,
  hiddenScenes: [],
  graphics: "auto",
  ambientWhenIdle: true,
  name: "",
  packSettings: {},
};
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: MusicTvSettings } | null = null;

function read(): MusicTvSettings {
  const raw = storage.get(storage.KEYS.MUSIC_TV_SETTINGS);
  if (cached && cached.raw === raw) return cached.value;
  let value = DEFAULTS;
  try {
    const parsed = JSON.parse(raw ?? "null") as Partial<MusicTvSettings> | null;
    if (parsed && typeof parsed === "object") {
      value = {
        visualizer: parsed.visualizer !== false,
        visualizerStyle: isMusicTvVisualizerStyle(parsed.visualizerStyle)
          ? parsed.visualizerStyle
          : DEFAULTS.visualizerStyle,
        lyricsOverlay: parsed.lyricsOverlay === true,
        hiddenScenes: Array.isArray(parsed.hiddenScenes)
          ? parsed.hiddenScenes
              .filter((key): key is string => typeof key === "string")
              .slice(0, MAX_HIDDEN_SCENES)
          : DEFAULTS.hiddenScenes,
        graphics: MUSIC_TV_GRAPHICS.includes(parsed.graphics as MusicTvGraphics)
          ? (parsed.graphics as MusicTvGraphics)
          : DEFAULTS.graphics,
        ambientWhenIdle: parsed.ambientWhenIdle !== false,
        name: typeof parsed.name === "string" ? parsed.name.slice(0, 40) : "",
        packSettings: readPackSettings(parsed.packSettings),
      };
    }
  } catch {
    // Unreadable: the defaults.
  }
  cached = { raw, value };
  return value;
}

export function musicTvSettings(): MusicTvSettings {
  return read();
}

export function setMusicTvSettings(change: Partial<MusicTvSettings>): void {
  storage.set(storage.KEYS.MUSIC_TV_SETTINGS, JSON.stringify({ ...read(), ...change }));
  for (const listener of listeners) listener();
}

/**
 * Sets one of a pack's settings on this screen, as its manifest allows the
 * value (a number is brought within its bounds and onto its steps). Values
 * kept for settings the pack no longer takes are let go. False for a
 * setting the pack does not have, or a value of another type.
 */
export function setMusicTvPackSetting(pack: VisualizerPack, key: string, value: unknown): boolean {
  // A setting the pack does not have, or one a style sets, or a value it does not take.
  const setting = adjustablePackSettings(pack).find((candidate) => candidate.key === key);
  if (!setting || packSettingValue(setting, value) === null) return false;
  const kept = keptPackSettings(pack, { ...read().packSettings[pack.id], [key]: value });
  setMusicTvSettings({ packSettings: { ...read().packSettings, [pack.id]: kept } });
  return true;
}

/** Forgets the settings set by hand for a pack on this screen: it draws with its defaults again. */
export function resetMusicTvPackSettings(packId: string): void {
  const { [packId]: _forgotten, ...rest } = read().packSettings;
  setMusicTvSettings({ packSettings: rest });
}

export function useMusicTvSettings(): MusicTvSettings {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
}

/**
 * A name for this screen from what the browser says it runs on, or "" when it
 * says nothing telling. These are product names, the same in every language.
 */
export function guessMusicTvName(userAgent: string): string {
  if (/SHIELD/i.test(userAgent)) return "Shield TV";
  if (/\bAFT[A-Z0-9]+\b|Fire TV/i.test(userAgent)) return "Fire TV";
  if (/Tizen/i.test(userAgent)) return "Samsung TV";
  if (/Web0S|webOS/i.test(userAgent)) return "LG TV";
  if (/BRAVIA/i.test(userAgent)) return "Sony TV";
  if (/Android TV|GoogleTV|Chromecast/i.test(userAgent)) return "Android TV";
  if (/CrKey/i.test(userAgent)) return "Chromecast";
  return "";
}
