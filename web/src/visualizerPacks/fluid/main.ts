import type { Rgb } from "../kit/colors";
import { trackColors } from "../kit/music";
import { packTestHook, pixelRatio, siloVis } from "../kit/siloVis";
import { createFluidSim, fluidCanvasSize, fluidQuality, type FluidSim } from "./fluidSim";
import { fluidColors, fluidGlow, fluidSplatter } from "./fluidSplats";

// Fluid, for a graphics card that can draw it: ink in the cover's colours,
// let into slow water by the music (fluidSplats.ts), every frame the
// television sends. Paused, it flows on a moment and stands. A card that
// does not keep up is told a coarser quality (the television's watch); a
// lost picture is made once more, and lost again the pack says it failed,
// and the television draws another style.

/** The fluid is worked out in steps of this long at most: a frame that came late is not a leap. */
const LONGEST_STEP = 1 / 20;
/** How fast the ink's colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;

/** The inks, for whoever looks: each as the three of its colour. */
const inksOf = (inks: readonly Rgb[]) =>
  inks.map((ink) => ink.map((part) => Math.round(part)).join(",")).join(" ");

const vis = siloVis();
const colors = trackColors(vis);
const timed = packTestHook().timed === true;
const splatsOf = fluidSplatter();
const glowOf = fluidGlow();
const shown: Rgb[] = [];
let inks: readonly Rgb[] = fluidColors([]);
let inksFrom: readonly Rgb[] | null = null;
let canvas: HTMLCanvasElement | null = null;
let sim: FluidSim | null = null;
let level = vis.state.quality;
let lostBefore = false;
let splats = 0;
let beats = 0;

const sized = () => {
  const ratio = pixelRatio(vis);
  return fluidCanvasSize(window.innerWidth * ratio, window.innerHeight * ratio);
};
const tell = () => {
  if (!canvas || !sim) return;
  const { sim: water, dye } = sim.sizes();
  canvas.dataset.quality = String(level);
  canvas.dataset.sim = water.join("x");
  canvas.dataset.dye = dye.join("x");
};

const lost = (event: Event) => {
  event.preventDefault();
  if (lostBefore) {
    vis.fail("the fluid's picture was lost twice");
    return;
  }
  lostBefore = true;
  mount();
};
const unmount = () => {
  canvas?.removeEventListener("webglcontextlost", lost);
  sim?.dispose();
  canvas?.remove();
  canvas = null;
  sim = null;
};
const mount = (): boolean => {
  unmount();
  // A canvas of its own each time: a lost context does not come back to its canvas.
  const made = document.createElement("canvas");
  Object.assign(made, sized());
  const fluid = createFluidSim(made, fluidQuality(level, made.height));
  if (!fluid) {
    vis.fail("no fluid on this card");
    return false;
  }
  canvas = made;
  sim = fluid;
  made.dataset.visualizerStyle = "fluid";
  made.dataset.inks = inksOf(inks);
  made.addEventListener("webglcontextlost", lost);
  document.body.append(made);
  tell();
  return true;
};

const toQuality = (next: number) => {
  if (next === level) return;
  level = next;
  if (canvas) sim?.setQuality(fluidQuality(level, canvas.height));
  tell();
};
// Another size of screen or window is another picture: the ink starts over.
const fit = () => {
  const size = sized();
  if (canvas && (size.width !== canvas.width || size.height !== canvas.height)) mount();
};
// The frame may have had no size yet when this script ran: by "init" it has.
vis.on("init", (init) => {
  toQuality(init.quality);
  fit();
});
vis.on("quality", toQuality);
vis.on("size", fit);

vis.onFrame(
  (music) => {
    if (!sim || !canvas) return false;
    const from = performance.now();
    const dt = Math.min(LONGEST_STEP, music.dt);
    // What sounds while the music is paused is the analyser's memory of it.
    const playing = music.playing;
    const beat = music.beat;
    const bass = playing ? music.bass : 0;
    const now = colors();
    if (inksFrom !== now) {
      inksFrom = now;
      inks = fluidColors(now);
      canvas.dataset.inks = inksOf(inks);
    }
    const turn = Math.min(1, COLOR_TURN * dt);
    for (let index = 0; index < inks.length; index++) {
      const to = inks[index]!;
      const was = shown[index] ?? to;
      shown[index] = [
        was[0] + (to[0] - was[0]) * turn,
        was[1] + (to[1] - was[1]) * turn,
        was[2] + (to[2] - was[2]) * turn,
      ];
    }
    shown.length = inks.length;
    const made = splatsOf({
      dt,
      beat,
      bands: [bass, playing ? music.mid : 0, playing ? music.high : 0],
      colors: shown,
    });
    for (const { x, y, dx, dy, color, radius } of made) sim.splat(x, y, dx, dy, color, radius);
    sim.step(dt);
    sim.render(glowOf(dt, beat, bass));
    canvas.dataset.level = bass.toFixed(3);
    splats += made.length;
    canvas.dataset.splats = String(splats);
    if (beat) canvas.dataset.beats = String(++beats);
    // For the browser checks: what each frame took.
    if (timed) {
      sim.finish();
      canvas.dataset.cost = (performance.now() - from).toFixed(2);
    }
  },
  { finish: () => sim?.finish() },
);

if (mount()) vis.ready();
