import { useSyncExternalStore } from "react";

import { v2 } from "@/api/v2/request";
import type { MusicTrack } from "@/lib/music/tracks";
import type {
  MusicQueueSource,
  MusicRadioSeed,
  MusicRepeat,
} from "@/pages/music/player/musicQueue";

// The music remote: a screen that plays for a room (Silo Music's television
// frame) and the clients of the same profile that control it. They talk over
// the server's relay: sendMusicRemoteMessage out, the music_remote events
// channel in. The server keeps nothing, so everything here lives while the
// page does: which screens were heard from, which one this client controls,
// and what that screen last said it plays.
//
// docs/architecture/music-tv.md has the messages.

/** The version of the messages' `data`; a screen says it in its hello. */
export const MUSIC_REMOTE_PROTOCOL = 1;
/** A screen reports at least this often, and is forgotten after three misses. */
export const SCREEN_REPORT_MS = 10_000;
const SCREEN_GONE_MS = 3 * SCREEN_REPORT_MS + 2000;
/** The most tracks a command or a report names; a longer queue is cut around the one playing. */
export const REMOTE_QUEUE_LIMIT = 500;

export type MusicRemoteKind = "discover" | "hello" | "state" | "command" | "bye";

export interface MusicRemoteMessage {
  from: string;
  to?: string;
  kind: MusicRemoteKind;
  data?: Record<string, unknown>;
}

/** The queue a screen plays, in play order, by track id. */
export interface MusicScreenQueue {
  ids: string[];
  /** Where in the screen's whole play order `ids` starts: past 0 for a long queue cut around the track playing. */
  offset: number;
  position: number;
  shuffle: boolean;
  repeat: MusicRepeat;
  source: MusicQueueSource | null;
  radio: MusicRadioSeed | null;
  /** The tracks autoplay added. */
  autoplayIds: string[];
}

/** What a screen last said it plays. */
export interface MusicScreenState {
  playing: boolean;
  /** Seconds into the track when the report was made. */
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  autoplay: boolean;
  trackId: string | null;
  /**
   * How the screen's ambient view draws the sound (a style of tvSettings.ts,
   * or one this client does not know yet), and whether it does. No style from
   * a screen that cannot draw the sound, or has no styles to choose from.
   */
  visualizerStyle: string | null;
  /** What the screen calls that style when it is a visualizer pack's: the pack's own name. */
  visualizerStyleName: string | null;
  /** The scene of the visualizer pack on the screen, when the pack has scenes to go through or hide. */
  packScene: string | null;
  /** Whether the pack has a next scene; true from a screen that does not say, which reports only such scenes. */
  packSceneCanNext: boolean;
  /** Whether the pack's scene can be hidden now. */
  packSceneCanHide: boolean;
  /** How many of the drawn pack's scenes are hidden on the screen (Milkdrop's are `milkdropHidden`). */
  packScenesHidden: number;
  /**
   * The drawn pack's settings that a viewer may change, by key, with the
   * pack's id and revision: what the settings are is in the list of packs.
   * Null from a screen whose pack has none, or that does not say.
   */
  packSettings: { pack: string; revision: string; values: Record<string, unknown> } | null;
  visualizer: boolean;
  /** Whether the screen's ambient view sets the line being sung over its picture; null from a screen that does not say. */
  lyricsOverlay: boolean | null;
  /**
   * The Milkdrop scene on the screen, by the name it shows, and whether it
   * can be hidden; null from a screen whose ambient view shows no Milkdrop
   * now, or that does not say.
   */
  milkdropScene: string | null;
  milkdropCanHide: boolean;
  /** How many Milkdrop scenes are hidden on the screen. */
  milkdropHidden: number;
  /** Changes when the queue does; a report carries the queue only then. */
  queueRev: number;
  queue: MusicScreenQueue | null;
  /** This client's clock when the report arrived. */
  receivedAt: number;
}

export interface MusicScreen {
  id: string;
  name: string;
  /** False until someone pressed a key on the screen: a browser plays no sound before. */
  ready: boolean;
  seenAt: number;
  state: MusicScreenState | null;
}

/** The commands a controller sends a screen, by `data.name`. */
export type MusicScreenCommand =
  | {
      name: "play";
      track_ids: string[];
      start_index: number;
      shuffle?: boolean;
      source?: MusicQueueSource | null;
      /** Start this far into the first track, as when a queue is handed over. */
      position?: number;
    }
  | { name: "add"; track_ids: string[] }
  | {
      name: "radio";
      seed: MusicRadioSeed;
      title: string;
      href: string;
      track_id?: string;
      library_id?: number;
    }
  | { name: "toggle" | "resume" | "pause" | "next" | "previous" | "shuffle" | "repeat" | "stop" }
  /** The next visualizer style; a visualizer that is off is turned on as it is. */
  | { name: "visualizer_style" }
  /** The line being sung over the ambient view's picture, on or off. */
  | { name: "lyrics_overlay"; on: boolean }
  /**
   * Milkdrop's next scene now; the scene that shows hidden on that screen
   * for good, and the next one; the hidden ones shown again.
   */
  | { name: "milkdrop_next" | "milkdrop_hide" | "milkdrop_unhide_all" }
  /**
   * The next scene of the visualizer pack on the screen; this scene hidden
   * for good on the screen, and the next; the drawn pack's hidden scenes
   * shown again.
   */
  | { name: "pack_scene_next" | "pack_scene_hide" | "pack_scene_unhide_all" }
  /** One of a pack's settings set on the screen, which checks it against the pack's manifest. */
  | { name: "pack_setting"; pack: string; key: string; value: unknown }
  /** A pack's settings back to its defaults on the screen. */
  | { name: "pack_settings_reset"; pack: string }
  | { name: "seek"; position: number }
  | { name: "volume"; volume: number; muted?: boolean }
  /**
   * The track at `position` in the screen's whole play order played or taken
   * off; `track_id` is the track the remote saw there, which the screen
   * looks for nearby when its queue changed since.
   */
  | { name: "jump" | "remove"; position: number; track_id?: string }
  | { name: "autoplay"; on: boolean };

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("")}`;
}

/** This page's name on the relay, made up when it loads. */
export const MUSIC_REMOTE_CLIENT_ID = randomId("c");

interface RemoteStore {
  /** The relay is heard: a bridge is mounted. */
  listening: boolean;
  screens: ReadonlyMap<string, MusicScreen>;
  /** The screen this client controls. */
  targetId: string | null;
  /** The tracks of the controlled screen's queue as far as they are known, by id. */
  tracks: ReadonlyMap<string, MusicTrack>;
}

const NO_SCREENS: ReadonlyMap<string, MusicScreen> = new Map();
const NO_TRACKS: ReadonlyMap<string, MusicTrack> = new Map();

let store: RemoteStore = {
  listening: false,
  screens: new Map(),
  targetId: null,
  tracks: new Map(),
};
const listeners = new Set<() => void>();

function update(next: Partial<RemoteStore>) {
  store = { ...store, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Sends a message through the relay. Failures are the caller's to show or to ignore. */
export function sendMusicRemoteMessage(message: Omit<MusicRemoteMessage, "from">): Promise<void> {
  return v2("POST /api/v2/catalog/music-remote/messages", {
    body: { from: MUSIC_REMOTE_CLIENT_ID, ...message },
  }).then(() => undefined);
}

// --- a screen's side ---------------------------------------------------------

/** What a screen does with the messages meant for it. */
export interface MusicScreenHandler {
  onDiscover: () => void;
  onCommand: (command: MusicScreenCommand, from: string) => void;
}

let screenHandler: MusicScreenHandler | null = null;

/** Makes this page a screen: the handler answers discovery and carries out commands. */
export function setMusicScreenHandler(handler: MusicScreenHandler | null): void {
  screenHandler = handler;
}

// --- a controller's side -----------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readQueue(value: unknown): MusicScreenQueue | null {
  if (!isRecord(value) || !Array.isArray(value.ids)) return null;
  const ids = value.ids.filter((id): id is string => typeof id === "string");
  const repeat = value.repeat === "all" || value.repeat === "one" ? value.repeat : "off";
  return {
    ids,
    offset: Math.max(0, Math.floor(readNumber(value.offset, 0))),
    position: Math.min(Math.max(0, readNumber(value.position, 0)), Math.max(0, ids.length - 1)),
    shuffle: value.shuffle === true,
    repeat,
    source: isRecord(value.source) ? (value.source as unknown as MusicQueueSource) : null,
    radio: isRecord(value.radio) ? (value.radio as unknown as MusicRadioSeed) : null,
    autoplayIds: Array.isArray(value.autoplay_ids)
      ? value.autoplay_ids.filter((id): id is string => typeof id === "string")
      : [],
  };
}

function readPackSettings(value: unknown): MusicScreenState["packSettings"] {
  if (!isRecord(value) || typeof value.pack !== "string" || !isRecord(value.values)) return null;
  return {
    pack: value.pack.slice(0, 40),
    revision: typeof value.revision === "string" ? value.revision.slice(0, 80) : "",
    values: value.values,
  };
}

function readState(data: Record<string, unknown>, before: MusicScreenState | null) {
  if (typeof data.queue_rev !== "number") return before;
  const queue = readQueue(data.queue);
  const state: MusicScreenState = {
    playing: data.playing === true,
    position: readNumber(data.position, 0),
    duration: readNumber(data.duration, 0),
    volume: readNumber(data.volume, 1),
    muted: data.muted === true,
    autoplay: data.autoplay !== false,
    trackId: typeof data.track_id === "string" ? data.track_id : null,
    visualizerStyle:
      typeof data.visualizer_style === "string" && data.visualizer_style
        ? data.visualizer_style
        : null,
    visualizerStyleName:
      typeof data.visualizer_style_name === "string" && data.visualizer_style_name
        ? data.visualizer_style_name.slice(0, 40)
        : null,
    packScene:
      typeof data.pack_scene === "string" && data.pack_scene ? data.pack_scene.slice(0, 80) : null,
    packSceneCanNext: data.pack_scene_can_next !== false,
    packSceneCanHide: data.pack_scene_can_hide === true,
    packScenesHidden: Math.max(0, Math.floor(readNumber(data.pack_scenes_hidden, 0))),
    packSettings: readPackSettings(data.pack_settings),
    visualizer: data.visualizer === true,
    lyricsOverlay: typeof data.lyrics_overlay === "boolean" ? data.lyrics_overlay : null,
    milkdropScene:
      typeof data.milkdrop_scene === "string" && data.milkdrop_scene ? data.milkdrop_scene : null,
    milkdropCanHide: data.milkdrop_can_hide === true,
    milkdropHidden: Math.max(0, Math.floor(readNumber(data.milkdrop_hidden, 0))),
    queueRev: data.queue_rev,
    // A report without the queue leaves the one known, while it is the same one.
    queue: queue ?? (before && before.queueRev === data.queue_rev ? before.queue : null),
    receivedAt: Date.now(),
  };
  return state;
}

/** Takes in a message the relay delivered. A bridge calls it for each event. */
export function receiveMusicRemoteMessage(raw: unknown): void {
  if (!isRecord(raw) || typeof raw.from !== "string" || typeof raw.kind !== "string") return;
  if (raw.from === MUSIC_REMOTE_CLIENT_ID) return;
  if (typeof raw.to === "string" && raw.to !== "" && raw.to !== MUSIC_REMOTE_CLIENT_ID) return;
  const data = isRecord(raw.data) ? raw.data : {};
  switch (raw.kind as MusicRemoteKind) {
    case "discover":
      screenHandler?.onDiscover();
      return;
    case "command":
      if (typeof data.name === "string") {
        screenHandler?.onCommand(data as unknown as MusicScreenCommand, raw.from);
      }
      return;
    case "hello":
    case "state": {
      const before = store.screens.get(raw.from);
      // A report from a screen never heard from is no screen yet: ask it who it is.
      if (!before && raw.kind === "state") {
        void sendMusicRemoteMessage({ kind: "discover", to: raw.from }).catch(() => {});
        return;
      }
      const screens = new Map(store.screens);
      const state = readState(data, before?.state ?? null);
      screens.set(raw.from, {
        id: raw.from,
        name: typeof data.name === "string" && data.name ? data.name : (before?.name ?? ""),
        ready: typeof data.ready === "boolean" ? data.ready : (before?.ready ?? false),
        seenAt: Date.now(),
        state,
      });
      update({ screens });
      // The controlled screen has a queue this client has not seen: ask for it.
      if (raw.from === store.targetId && state && !state.queue && state.trackId) {
        void sendMusicRemoteMessage({ kind: "discover", to: raw.from }).catch(() => {});
      }
      return;
    }
    case "bye": {
      if (!store.screens.has(raw.from)) return;
      const screens = new Map(store.screens);
      screens.delete(raw.from);
      update({ screens, targetId: store.targetId === raw.from ? null : store.targetId });
      return;
    }
  }
}

/** Forgets the screens that stopped reporting. */
function forgetSilentScreens() {
  const now = Date.now();
  const gone = Array.from(store.screens.values()).filter(
    (screen) => now - screen.seenAt > SCREEN_GONE_MS,
  );
  if (gone.length === 0) return;
  const screens = new Map(store.screens);
  for (const screen of gone) screens.delete(screen.id);
  update({
    screens,
    targetId: store.targetId && screens.has(store.targetId) ? store.targetId : null,
  });
}

let sweep: number | null = null;

/**
 * A bridge to the relay came up or went down. With one up, this client asks
 * which screens are there; with none, it hears nothing and controls nothing.
 */
export function setMusicRemoteListening(listening: boolean): void {
  if (listening === store.listening) return;
  if (listening) {
    update({ listening });
    sweep = window.setInterval(forgetSilentScreens, SCREEN_REPORT_MS);
    void sendMusicRemoteMessage({ kind: "discover" }).catch(() => {});
    return;
  }
  if (sweep !== null) window.clearInterval(sweep);
  sweep = null;
  update({ listening, screens: new Map(), targetId: null });
}

/** Asks again which screens are there, as when the list of them is opened. */
export function discoverMusicScreens(): void {
  if (store.listening) void sendMusicRemoteMessage({ kind: "discover" }).catch(() => {});
}

/** The screens of this profile that were heard from, by name. */
export function useMusicScreens(): MusicScreen[] {
  const screens = useSyncExternalStore(
    subscribe,
    () => store.screens,
    () => NO_SCREENS,
  );
  return Array.from(screens.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/** The screen this client controls, with what it last reported; null when it controls none. */
export function useMusicRemoteTarget(): MusicScreen | null {
  return useSyncExternalStore(
    subscribe,
    () => (store.targetId ? (store.screens.get(store.targetId) ?? null) : null),
    // A page rendered on a server controls nothing.
    () => null,
  );
}

export function musicRemoteTarget(): MusicScreen | null {
  return store.targetId ? (store.screens.get(store.targetId) ?? null) : null;
}

/** Starts controlling a screen, or stops with null. */
export function setMusicRemoteTarget(id: string | null): void {
  if (id !== null && !store.screens.has(id)) return;
  update({ targetId: id });
  // What it plays now, queue included.
  if (id) void sendMusicRemoteMessage({ kind: "discover", to: id }).catch(() => {});
}

/** Tells the controlled screen what to do. */
export function sendMusicScreenCommand(command: MusicScreenCommand): Promise<void> {
  const target = store.targetId;
  if (!target) return Promise.resolve();
  return sendMusicRemoteMessage({
    kind: "command",
    to: target,
    data: command as unknown as Record<string, unknown>,
  });
}

/** Shows a change on the controlled screen at once, ahead of its own report. */
export function expectMusicScreenState(change: Partial<MusicScreenState>): void {
  const target = musicRemoteTarget();
  if (!target?.state) return;
  const screens = new Map(store.screens);
  screens.set(target.id, { ...target, state: { ...target.state, ...change } });
  update({ screens });
}

/** The tracks this client knows, by id: the ones it sent a screen and the ones it read. */
export function useMusicRemoteTracks(): ReadonlyMap<string, MusicTrack> {
  return useSyncExternalStore(
    subscribe,
    () => store.tracks,
    () => NO_TRACKS,
  );
}

export function rememberMusicRemoteTracks(tracks: readonly MusicTrack[]): void {
  if (tracks.every((track) => store.tracks.get(track.contentId) === track)) return;
  const known = new Map(store.tracks);
  for (const track of tracks) known.set(track.contentId, track);
  update({ tracks: known });
}

/** Where a screen is in its track now, going by its last report and this client's clock. */
export function musicScreenPosition(state: MusicScreenState, now = Date.now()): number {
  const elapsed = state.playing ? Math.max(0, now - state.receivedAt) / 1000 : 0;
  const position = state.position + elapsed;
  return state.duration > 0 ? Math.min(position, state.duration) : position;
}

/** For tests: back to a page that has heard nothing. */
export function resetMusicRemote(): void {
  if (sweep !== null) window.clearInterval(sweep);
  sweep = null;
  screenHandler = null;
  store = { listening: false, screens: new Map(), targetId: null, tracks: new Map() };
}
