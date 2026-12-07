import type { Rgb } from "../kit/colors";
import { perStep, trackColors } from "../kit/music";
import { siloVis } from "../kit/siloVis";
import {
  aurora2dPainter,
  AURORA_2D_SIZE,
  AURORA_BLOBS,
  AURORA_GL_SIZE,
  auroraColors,
  auroraGlPainter,
  type AuroraPainter,
} from "./auroraPainters";

// Aurora across the view (auroraPainters.ts): a style of its own, and with
// the setting `held` the picture behind the lyric video's words, held back.
// The colours go over to a new cover's slowly. Drawn by a shader where the
// browser has WebGL, else with gradients; a lost WebGL picture is drawn on
// with the gradients.

/**
 * How fast the blobs swell with the low end and settle again, and how fast
 * the colours go over to another cover's: shares of the way a frame of
 * {@link TUNED_MS}, the pace these were set at when Aurora was drawn twenty
 * times a second. It is drawn thirty times now; the pace is the same.
 */
const SWELL_RISE = 0.12;
const SWELL_FALL = 0.035;
const USUAL = 0.04;
const COLOR_TURN = 0.035;
const TUNED_MS = 50;
/** How much a beat that stands out of the low end counts over the low end itself. */
const SWELL_BEAT = 2.5;

const vis = siloVis();
const colors = trackColors(vis);
let wanted: readonly Rgb[] = [];
let wantedOf: readonly Rgb[] | null = null;
const held = (values: Record<string, unknown>) => {
  if (values.held === true) document.body.dataset.held = "";
  else delete document.body.dataset.held;
};
vis.on("init", (init) => held(init.settings));
vis.on("settings", held);

let canvas: HTMLCanvasElement;
let paint: AuroraPainter | null = null;
const shown: Rgb[] = [];
let seconds = Math.random() * 600;
let swell = 0;
let usual = 0;

const lost = () => mount(false);
const mount = (webgl: boolean) => {
  if (canvas) {
    canvas.removeEventListener("webglcontextlost", lost);
    canvas.remove();
  }
  canvas = document.createElement("canvas");
  Object.assign(canvas, webgl ? AURORA_GL_SIZE : AURORA_2D_SIZE);
  paint = webgl ? auroraGlPainter(canvas) : aurora2dPainter(canvas);
  if (!paint && webgl) {
    mount(false);
    return;
  }
  canvas.dataset.visualizerStyle = "aurora";
  canvas.dataset.renderer = webgl ? "webgl" : "2d";
  canvas.addEventListener("webglcontextlost", lost);
  document.body.append(canvas);
};
mount(true);

vis.onFrame((music) => {
  const dt = music.dt;
  seconds += Math.min(0.2, dt);
  const bass = music.bass;
  // A steady bass line holds the blobs a little swollen; a beat above it moves them.
  usual += (bass - usual) * perStep(USUAL, dt, TUNED_MS);
  const heard = Math.min(1, bass * 0.5 + Math.max(0, bass - usual) * SWELL_BEAT);
  swell += (heard - swell) * perStep(heard > swell ? SWELL_RISE : SWELL_FALL, dt, TUNED_MS);
  const now = colors();
  if (wantedOf !== now) {
    wantedOf = now;
    wanted = auroraColors(now);
  }
  const turn = perStep(COLOR_TURN, dt, TUNED_MS);
  for (let blob = 0; blob < AURORA_BLOBS; blob++) {
    const to = wanted[blob % wanted.length]!;
    const from = shown[blob] ?? to;
    shown[blob] = [
      from[0] + (to[0] - from[0]) * turn,
      from[1] + (to[1] - from[1]) * turn,
      from[2] + (to[2] - from[2]) * turn,
    ];
  }
  paint?.(seconds, swell, shown);
  canvas.dataset.level = swell.toFixed(3);
});
vis.ready();
