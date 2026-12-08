import type { MusicQueueSource, MusicRadioSeed } from "@/pages/music/player/musicQueue";

import type { MusicScreenCommand } from "./remote";

// What a screen is told, read with suspicion. A command comes from another
// client of the profile over the relay, and a queue's source is kept in the
// browser and shown as a link: nothing is taken further than its shape, a
// list is capped, a number is finite and in its range, and an address is a
// page of this app.

/** The most tracks a command or a report names; a longer queue is cut around the one playing. */
export const REMOTE_QUEUE_LIMIT = 500;
/** The longest id, title or name a command carries. */
const MAX_TEXT = 500;
/** The longest address a source or a radio names. */
const MAX_HREF = 2000;
/** The longest a seek may go: a day, past any track. */
const MAX_SEEK_SECONDS = 86_400;

const SOURCE_KINDS: ReadonlySet<string> = new Set<MusicQueueSource["kind"]>([
  "album",
  "playlist",
  "artist",
  "liked",
  "radio",
]);

const SIMPLE_COMMANDS: ReadonlySet<string> = new Set([
  "toggle",
  "resume",
  "pause",
  "next",
  "previous",
  "shuffle",
  "repeat",
  "stop",
  "visualizer_style",
  "milkdrop_next",
  "milkdrop_hide",
  "milkdrop_unhide_all",
  "pack_scene_next",
  "pack_scene_hide",
  "pack_scene_unhide_all",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TEXT): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}

function id(value: unknown): string | null {
  const read = text(value);
  return read !== null && read !== "" ? read : null;
}

function ids(value: unknown, max = REMOTE_QUEUE_LIMIT): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return null;
  const read = value.map(id);
  return read.every((entry): entry is string => entry !== null) ? read : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? (value as number)
    : null;
}

/**
 * Whether an address is a page of this app: a path from the root, and not
 * one a browser reads as another host (`//host`, `/\host`).
 */
export function isAppPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_HREF &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
  );
}

/** A queue's source, or null for anything that is not one. */
export function readQueueSource(value: unknown): MusicQueueSource | null {
  if (!isRecord(value) || typeof value.kind !== "string" || !SOURCE_KINDS.has(value.kind)) {
    return null;
  }
  const title = text(value.title);
  if (title === null || !isAppPath(value.href)) return null;
  return { kind: value.kind as MusicQueueSource["kind"], title, href: value.href };
}

/** A radio's seed, or null for anything that is not one. */
export function readRadioSeed(value: unknown): MusicRadioSeed | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case "track": {
      const trackId = id(value.trackId);
      return trackId ? { kind: "track", trackId } : null;
    }
    case "album": {
      const albumId = id(value.albumId);
      return albumId ? { kind: "album", albumId } : null;
    }
    case "artist": {
      const artistId = id(value.artistId);
      return artistId ? { kind: "artist", artistId } : null;
    }
    case "genre": {
      const genre = id(value.genre);
      return genre ? { kind: "genre", genre } : null;
    }
    case "tracks": {
      const trackIds = ids(value.trackIds);
      return trackIds ? { kind: "tracks", trackIds } : null;
    }
    default:
      return null;
  }
}

function readPlay(data: Record<string, unknown>): MusicScreenCommand | null {
  const trackIds = ids(data.track_ids);
  if (!trackIds) return null;
  const startIndex = wholeNumber(data.start_index, 0, trackIds.length - 1);
  if (startIndex === null) return null;
  if (data.shuffle !== undefined && typeof data.shuffle !== "boolean") return null;
  const position = finite(data.position);
  return {
    name: "play",
    track_ids: trackIds,
    start_index: startIndex,
    ...(data.shuffle !== undefined ? { shuffle: data.shuffle } : {}),
    // A source that is not one is dropped, not the queue.
    source: readQueueSource(data.source),
    ...(position !== null ? { position: Math.min(Math.max(0, position), MAX_SEEK_SECONDS) } : {}),
  };
}

function readRadio(data: Record<string, unknown>): MusicScreenCommand | null {
  const seed = readRadioSeed(data.seed);
  const title = text(data.title);
  if (!seed || title === null || !isAppPath(data.href)) return null;
  const trackId = data.track_id === undefined ? undefined : id(data.track_id);
  const libraryId =
    data.library_id === undefined ? undefined : wholeNumber(data.library_id, 1, 2 ** 31 - 1);
  if (trackId === null || libraryId === null) return null;
  return {
    name: "radio",
    seed,
    title,
    href: data.href,
    ...(trackId !== undefined ? { track_id: trackId } : {}),
    ...(libraryId !== undefined ? { library_id: libraryId } : {}),
  };
}

function readPackSetting(data: Record<string, unknown>): MusicScreenCommand | null {
  const pack = id(data.pack);
  const key = id(data.key);
  const value = data.value;
  const fits =
    typeof value === "boolean" ||
    finite(value) !== null ||
    (typeof value === "string" && value.length <= MAX_TEXT);
  // What the value may be is the pack's manifest's to say, on the screen.
  return pack && key && fits ? { name: "pack_setting", pack, key, value } : null;
}

/** A command a screen was sent, or null for anything that is not one. */
export function readScreenCommand(data: unknown): MusicScreenCommand | null {
  if (!isRecord(data) || typeof data.name !== "string") return null;
  const name = data.name;
  if (SIMPLE_COMMANDS.has(name)) return { name } as MusicScreenCommand;
  switch (name) {
    case "play":
      return readPlay(data);
    case "add": {
      const trackIds = ids(data.track_ids);
      return trackIds ? { name, track_ids: trackIds } : null;
    }
    case "radio":
      return readRadio(data);
    case "lyrics_overlay":
    case "autoplay":
      return typeof data.on === "boolean" ? { name, on: data.on } : null;
    case "pack_setting":
      return readPackSetting(data);
    case "pack_settings_reset": {
      const pack = id(data.pack);
      return pack ? { name, pack } : null;
    }
    case "seek": {
      const position = finite(data.position);
      return position === null
        ? null
        : { name, position: Math.min(Math.max(0, position), MAX_SEEK_SECONDS) };
    }
    case "volume": {
      const volume = finite(data.volume);
      if (volume === null) return null;
      if (data.muted !== undefined && typeof data.muted !== "boolean") return null;
      return {
        name,
        volume: Math.min(1, Math.max(0, volume)),
        ...(data.muted !== undefined ? { muted: data.muted } : {}),
      };
    }
    case "jump":
    case "remove": {
      const position = wholeNumber(data.position, 0, Number.MAX_SAFE_INTEGER);
      const trackId = data.track_id === undefined ? undefined : id(data.track_id);
      if (position === null || trackId === null) return null;
      return { name, position, ...(trackId !== undefined ? { track_id: trackId } : {}) };
    }
    default:
      return null;
  }
}
