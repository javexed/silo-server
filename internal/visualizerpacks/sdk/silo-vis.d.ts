// The shapes of silo-vis/1, the protocol between the television and a
// visualizer pack, and of the helper silo-vis.js puts at window.SiloVis.
// Every message is an object with `silo: "silo-vis/1"` and a `type`; the
// helper takes care of both.

/** A colour: red, green and blue, 0 to 255. */
export type SiloVisColor = [number, number, number];

/** Sent once, in answer to the pack's hello. */
export interface SiloVisInit {
  protocol: "silo-vis/1";
  pack: { id: string; revision: string };
  /** How much the screen's graphics card was measured to manage. */
  tier: "light" | "full";
  /** The level of quality to draw at: 0 is the pack's best, up to quality_levels - 1. */
  quality: number;
  size: SiloVisSize;
  reducedMotion: boolean;
  /**
   * The pack's settings by key, one for each of the manifest's: the value
   * set on this screen, or the default. A number is within its min and max
   * and on its steps, a select one of its options' values. The values of a
   * style of Silo's own drawn by a pack that ships may be set by the style.
   */
  settings: Record<string, string | number | boolean>;
  /**
   * What a frame of the television's own measure of the graphics card took
   * (a fluid drawn off the screen), in milliseconds; null where the card was
   * not measured. A heavy pack may start lower by it.
   */
  measuredFrameMs: number | null;
  /** The keys of the pack's scenes hidden on this screen (see `scene`). */
  hiddenScenes: string[];
  view: SiloVisView;
  audio: {
    sampleRate: number;
    /** The length of a frame's `spectrum` and `db`: bin n is n * sampleRate / (2 * spectrumBins) Hz. */
    spectrumBins: number;
    waveformSamples: number;
    /** The length of a frame's `left` and `right`; 0 unless the manifest asks for audio.stereo. */
    stereoBins: number;
  };
}

/** What the television sets over the pack's view: the line being sung, over its lower middle. */
export interface SiloVisView {
  lyrics: boolean;
}

/** The pack's view in CSS pixels, and device pixels to one of them. */
export interface SiloVisSize {
  width: number;
  height: number;
  dpr: number;
}

/** Sent after init and whenever the track or its cover changes. */
export interface SiloVisTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Seconds; 0 when not known. */
  duration: number;
  /** The cover's colours, most telling first; two at least. */
  colors: SiloVisColor[];
  /** The cover, 1024 pixels at most on its longer side; null for a track without one. The pack owns it. */
  cover: ImageBitmap | null;
}

/** Sent after each track: its lyrics, or no lines. */
export interface SiloVisLyrics {
  /** Whether the lines have their times; where not, every startMs is null. */
  synced: boolean;
  lines: { startMs: number | null; text: string }[];
}

/** One frame of music. Its arrays are the pack's own to keep or change. */
export interface SiloVisFrame {
  /** Counts up from 1. */
  frame: number;
  /** Milliseconds, the television's clock. */
  time: number;
  /** Seconds since the frame before, 0.1 at most. */
  dt: number;
  /** Seconds into the track. */
  position: number;
  playing: boolean;
  /** The spectrum, smoothed over time: 0 to 255 for -100 to -30 dB. */
  spectrum: Uint8Array;
  /** The spectrum of this moment alone, in dB. */
  db: Float32Array;
  /** The newest samples of the sound, -1 to 1. */
  waveform: Float32Array;
  /** Each channel's spectrum of this moment in dB, finer than `db`; null unless asked for. */
  left: Float32Array | null;
  right: Float32Array | null;
  /** Each channel's newest 1024 samples, -1 to 1; null unless audio.stereo is asked for. */
  leftWave: Float32Array | null;
  rightWave: Float32Array | null;
  /** How loud the low end, the middle and the top are, 0 to 1. */
  bass: number;
  mid: number;
  high: number;
  /** Whether a beat fell in this frame. */
  beat: boolean;
}

export interface SiloVis {
  protocol: "silo-vis/1";
  /** The newest of what the television said. */
  state: {
    init: SiloVisInit | null;
    track: SiloVisTrack | null;
    lyrics: SiloVisLyrics | null;
    size: SiloVisSize | null;
    quality: number;
    settings: Record<string, string | number | boolean>;
    tier: "light" | "full" | null;
    hidden: string[];
    view: SiloVisView;
  };
  on(name: "init", listener: (init: SiloVisInit) => void): void;
  on(name: "track", listener: (track: SiloVisTrack) => void): void;
  on(name: "lyrics", listener: (lyrics: SiloVisLyrics) => void): void;
  on(name: "size", listener: (size: SiloVisSize) => void): void;
  /** The television found the pack's frames late: draw at this level from here on. */
  on(name: "quality", listener: (level: number) => void): void;
  /**
   * The viewer changed a setting (on the television or a phone), or the
   * style changed to another of the same pack: every value, as in `init`.
   * Called at once when added after `init`.
   */
  on(name: "settings", listener: (values: Record<string, string | number | boolean>) => void): void;
  /** The viewer asked for the pack's next scene, or to hide this one (and so the next). */
  on(name: "scene", listener: (action: "next" | "hide") => void): void;
  /** The screen's graphics tier changed; the quality starts again at 0. */
  on(name: "tier", listener: (tier: "light" | "full") => void): void;
  /** The keys of the pack's scenes hidden on this screen changed. */
  on(name: "hidden", listener: (keys: string[]) => void): void;
  /** What the television sets over the view changed. */
  on(name: "view", listener: (view: SiloVisView) => void): void;
  /**
   * `callback` draws each frame and answers false when it drew nothing;
   * `finish` waits for the graphics card when the television measures a
   * frame; `cost` answers what frames cost of late, in milliseconds, for a
   * pack that cannot wait for its card in the frame.
   */
  onFrame(
    callback: (music: SiloVisFrame) => void | boolean,
    options?: { finish?: () => void; cost?: () => number | null },
  ): void;
  /** The pack can draw: frames come from here on. */
  ready(): void;
  /** The pack cannot go on: the television draws another style. */
  fail(reason: unknown): void;
  /**
   * Which of its scenes the pack shows; null for none. With `key` the scene
   * can be hidden on the screen: Hide scene is offered while `canHide`.
   * The name is shown when it changes; `announce` false leaves it off the screen.
   */
  scene(
    name: string | null,
    canNext?: boolean,
    more?: { key?: string; canHide?: boolean; announce?: boolean },
  ): void;
  /** The pack's other files: the ones its entry page does not name as a script or a stylesheet. */
  text(path: string): string;
  json(path: string): unknown;
  bytes(path: string): Uint8Array;
  /**
   * A blob: address, for an image or a worker. Not for a font: the policy
   * takes fonts from data: only, so give `new FontFace(name, bytes(path))`.
   */
  url(path: string): string;
}

declare global {
  interface Window {
    SiloVis: SiloVis;
  }
  const SiloVis: SiloVis;
}
