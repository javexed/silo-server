import { useSyncExternalStore } from "react";

import { storage } from "@/utils/storage";

// How this browser's television page behaves: kept here, since a television
// is a place, not a profile.

export interface MusicTvSettings {
  /** Draw the sound in the ambient view, where the browser can. */
  visualizer: boolean;
  /** Go to the ambient view after a while without a key on now playing. */
  ambientWhenIdle: boolean;
  /** What the profile's other devices call this screen; "" for the name guessed from the browser. */
  name: string;
}

const DEFAULTS: MusicTvSettings = { visualizer: true, ambientWhenIdle: true, name: "" };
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
        ambientWhenIdle: parsed.ambientWhenIdle !== false,
        name: typeof parsed.name === "string" ? parsed.name.slice(0, 40) : "",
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
