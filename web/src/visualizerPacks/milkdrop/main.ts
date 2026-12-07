import butterchurn, { type ButterchurnVisualizer } from "butterchurn";

import { waveBytes } from "../kit/music";
import { pixelRatio, siloVis } from "../kit/siloVis";
import { MILKDROP_PRESETS, type MilkdropPreset } from "./presets";
import { canHideScene, hiddenScenesOf, nextSceneTurn, sceneKey, type MilkdropSet } from "./scenes";

// Milkdrop, by Butterchurn, on WebGL 2: the two styles Milkdrop Calm and
// Milkdrop Wild are this pack with its setting `set` calm or wild, and going
// from one to the other blends, in the one picture. A preset stays for
// minutes, over as many tracks as that takes, and the next one, each of the
// set in its turn, is blended in slowly when a track starts, or at once when
// the viewer asks for it; the ones hidden on the television are passed over
// (scenes.ts). The sound is the television's: each frame's samples, which
// Butterchurn takes in place of analysers of its own.

/**
 * The picture is drawn at this many lines at most and stretched: a
 * television's processor is small. The calm presets are the costlier ones to
 * draw, and soft enough to be stretched further.
 */
const MAX_LINES: Record<MilkdropSet, number> = { milkdrop_calm: 540, milkdrop: 720 };
/**
 * A graphics card for the full styles draws both sets at the screen's own
 * size, up to the first of these lines, and on a finer grid. When it does not
 * keep up the television tells the next level (`quality`), and after the
 * last the screen is light, and the sizes above.
 */
const FULL_MAX_LINES = [2160, 1440, 1080] as const;
/** The grid a preset's per-vertex equations are worked out on: Butterchurn's own, and the finer one. */
const MESH = { width: 48, height: 36 };
const FULL_MESH = { width: 64, height: 48 };
/**
 * A preset stays this long, over as many tracks as that takes: the first
 * track to start after it gets another. One track longer than the second
 * figure gets another without waiting for its end.
 */
const HOLD_MS = 5 * 60_000;
const LONGEST_HOLD_MS = 12 * 60_000;
/**
 * Another preset is blended in over this many seconds, and the other set's,
 * or one asked for by hand, over these.
 */
const BLEND_SECONDS = 8;
const SET_BLEND_SECONDS = 3;
const ASKED_BLEND_SECONDS = 3;

const NAMES: Record<MilkdropSet, readonly string[]> = {
  milkdrop_calm: MILKDROP_PRESETS.milkdrop_calm.map((preset) => preset.name),
  milkdrop: MILKDROP_PRESETS.milkdrop.map((preset) => preset.name),
};

/** The presets in an order of this page's own. */
function shuffled(presets: readonly MilkdropPreset[]): MilkdropPreset[] {
  const order = [...presets];
  for (let at = order.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [order[at], order[other]] = [order[other]!, order[at]!];
  }
  return order;
}

/** The set a value of the setting names. */
const setOf = (values: Record<string, unknown>): MilkdropSet =>
  values.set === "calm" ? "milkdrop_calm" : "milkdrop";

// The package is a CommonJS bundle of an ES module: which of the two a bundler
// hands over as its default depends on the bundler.
const { createVisualizer } =
  (butterchurn as typeof butterchurn & { default?: typeof butterchurn }).default ?? butterchurn;

const vis = siloVis();
const canvas = document.createElement("canvas");
document.body.append(canvas);
// Butterchurn's own context, once it has made it.
let gl: WebGL2RenderingContext | null = null;
// Each set is gone through in an order of its own, and around again.
const orders = {
  milkdrop_calm: shuffled(MILKDROP_PRESETS.milkdrop_calm),
  milkdrop: shuffled(MILKDROP_PRESETS.milkdrop),
};
const turns = { milkdrop_calm: 0, milkdrop: 0 };
let set: MilkdropSet = "milkdrop";
let shownAt = 0;
let shown: MilkdropPreset | null = null;
let trackId: string | null = null;
// How far down the full sizes the card has been taken; null on the light tier.
let level: number | null = null;
let visualizer: ButterchurnVisualizer | null = null;
const wave = new Uint8Array(1024).fill(128);
const left = new Uint8Array(1024).fill(128);
const right = new Uint8Array(1024).fill(128);

/** The picture's size, by the tier and the level. */
function sizeOf(): { width: number; height: number } {
  const height = window.innerHeight;
  const most =
    level === null
      ? Math.min(MAX_LINES[set], Math.round(height))
      : Math.min(FULL_MAX_LINES[level] ?? 1080, Math.round(height * pixelRatio(vis)));
  const lines = Math.max(180, most);
  const aspect = height > 0 ? window.innerWidth / height : 16 / 9;
  return { width: Math.round(lines * aspect), height: lines };
}

function fit(): void {
  if (!visualizer) return;
  const size = sizeOf();
  canvas.dataset.quality = level === null ? "light" : String(level);
  if (size.width === canvas.width && size.height === canvas.height) return;
  canvas.width = size.width;
  canvas.height = size.height;
  visualizer.setRendererSize(size.width, size.height);
}

/** Says which scene shows, and whether it can be hidden; named on the screen only when it was asked for. */
function tell(asked: boolean): void {
  if (!shown) return;
  vis.scene(shown.title, true, {
    key: sceneKey(set, shown.name),
    canHide: canHideScene(set, NAMES[set], vis.state.hidden, shown.name),
    announce: asked,
  });
}

/** The next preset of a set, blended in over `blendSeconds`. */
function load(to: MilkdropSet, blendSeconds: number, asked = false): void {
  if (!visualizer) return;
  set = to;
  const order = orders[to];
  const hidden = hiddenScenesOf(to, NAMES[to], vis.state.hidden);
  const turn = nextSceneTurn(
    order.map((preset) => preset.name),
    turns[to],
    hidden,
  );
  turns[to] = turn + 1;
  const next = order[turn % order.length]!;
  fit();
  visualizer.loadPreset(next.preset, blendSeconds);
  shownAt = Date.now();
  shown = next;
  canvas.dataset.visualizerStyle = to;
  canvas.dataset.preset = next.name;
  tell(asked);
}

/** The screen's tier: the full sizes and the finer grid, or the light ones. */
function toTier(tier: "light" | "full" | null): void {
  const next = tier === "full" ? 0 : null;
  if (next === level) return;
  level = next;
  const mesh = level === null ? MESH : FULL_MESH;
  visualizer?.setInternalMeshSize(mesh.width, mesh.height);
  fit();
}

vis.on("init", (init) => {
  set = setOf(init.settings);
  level = init.tier === "full" ? Math.min(init.quality, FULL_MAX_LINES.length - 1) : null;
  try {
    const size = sizeOf();
    const mesh = level === null ? MESH : FULL_MESH;
    canvas.width = size.width;
    canvas.height = size.height;
    // An audio context that is never heard: Butterchurn takes its rate, and
    // the sound comes with each frame.
    const context = new OfflineAudioContext(2, 128, init.audio.sampleRate);
    visualizer = createVisualizer(context, canvas, {
      ...size,
      meshWidth: mesh.width,
      meshHeight: mesh.height,
      pixelRatio: 1,
      textureRatio: 1,
    });
    gl = canvas.getContext("webgl2");
    load(set, 0);
  } catch (error) {
    vis.fail(error);
    return;
  }
  vis.ready();
});
vis.on("settings", (values) => {
  const to = setOf(values);
  if (to !== set) load(to, SET_BLEND_SECONDS);
});
vis.on("tier", toTier);
vis.on("quality", (next) => {
  if (level === null) return;
  level = Math.min(next, FULL_MAX_LINES.length - 1);
  fit();
});
vis.on("size", fit);
// A track that starts when the preset has had its time gets another.
vis.on("track", (track) => {
  if (trackId === track.id) return;
  const first = trackId === null;
  trackId = track.id;
  if (!first && Date.now() - shownAt >= HOLD_MS) load(set, BLEND_SECONDS);
});
// Scenes hidden or shown again: whether this one can be hidden is said anew;
// unless it is this one that was hidden, for which the next comes at once
// ("scene"), so its buttons do not flicker in between.
vis.on("hidden", () => {
  if (shown && hiddenScenesOf(set, NAMES[set], vis.state.hidden).has(shown.name)) return;
  tell(false);
});
// Another scene asked for; for "hide", the television has hidden this one already.
vis.on("scene", () => load(set, ASKED_BLEND_SECONDS, true));
canvas.addEventListener("webglcontextlost", () => vis.fail("Milkdrop's picture was lost"));

vis.onFrame(
  (music) => {
    // A paused picture stands still at once, as it is.
    if (!visualizer || !music.playing) return false;
    if (Date.now() - shownAt >= LONGEST_HOLD_MS) load(set, BLEND_SECONDS);
    waveBytes(music.waveform, wave);
    waveBytes(music.leftWave ?? music.waveform, left);
    waveBytes(music.rightWave ?? music.waveform, right);
    visualizer.render({
      audioLevels: { timeByteArray: wave, timeByteArrayL: left, timeByteArrayR: right },
    });
  },
  {
    // Reading a pixel back waits for the frame to be drawn.
    finish: () => {
      gl?.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    },
  },
);
