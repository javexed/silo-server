import type { Rgb } from "../kit/colors";
import {
  colorsSaid,
  fillPalette,
  fullCanvasSize,
  PALETTE_COLORS,
  turnColors,
} from "../kit/fullStyleParts";
import { trackColors } from "../kit/music";
import { packTestHook, pixelRatio, siloVis } from "../kit/siloVis";
import { fluidColors } from "../fluid/fluidSplats";
import { particleCount, particleMusic } from "./particleField";
import { createParticleField, type ParticleField } from "./particleGpu";

// Particles HD, for a graphics card that can draw it and a browser with
// WebGPU on that card: up to a million dots in the cover's colours that
// gather in shapes and are stirred by the music (particleField.ts). How many
// is the card's: a million where the television measured it quick, half
// that otherwise, halved with each step of quality the television's watch
// takes it down. A lost device is asked for once more; lost again, or not to
// be had, the pack says it failed.

/** How fast the colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;
/** What a frame cost is the least of this many measured last: one that waited for the page is not the card's. */
const COSTS_KEPT = 5;
/** A frame the card has not said it has drawn is waited for this long; then the next is sent all the same. */
const LONGEST_WAIT_MS = 1000;

const vis = siloVis();
const colors = trackColors(vis);
const hook = packTestHook();
const palette = new Float32Array(4 * PALETTE_COLORS);
const musicOf = particleMusic();
const shown: Rgb[] = [];
const costs: number[] = [];
let inks: readonly Rgb[] = fluidColors([]);
let inksFrom: readonly Rgb[] | null = null;
let canvas: HTMLCanvasElement | null = null;
let field: ParticleField | null = null;
let level = 0;
let frameMs: number | null = null;
// When the frame the card is still drawing was sent; 0 once it has said it is done.
let sent = 0;
let mounts = 0;
let lostBefore = false;
let beats = 0;

const sized = () => {
  const ratio = pixelRatio(vis);
  return fullCanvasSize(window.innerWidth * ratio, window.innerHeight * ratio);
};
const tell = () => {
  if (!canvas) return;
  canvas.dataset.quality = String(level);
  canvas.dataset.count = String(particleCount(level, frameMs));
};
vis.on("quality", (next) => {
  level = next;
  field?.setCount(particleCount(level, frameMs));
  costs.length = 0;
  tell();
});
// Another size of screen or window: the same dots on a canvas of that size.
vis.on("size", () => {
  const size = sized();
  if (canvas && field && (size.width !== canvas.width || size.height !== canvas.height)) {
    Object.assign(canvas, size);
    field.resize();
  }
});

const unmount = () => {
  const had = field;
  field = null;
  had?.dispose();
  canvas?.remove();
  canvas = null;
  costs.length = 0;
  sent = 0;
};
const mount = async (): Promise<boolean> => {
  unmount();
  const mine = ++mounts;
  // A canvas of its own each time: a device that was lost does not come back to its canvas.
  const made = document.createElement("canvas");
  Object.assign(made, sized());
  const created = await createParticleField(made, particleCount(0, frameMs), {
    software: hook.softwareWebGpu,
  });
  if (mine !== mounts) {
    created?.dispose();
    return false;
  }
  if (!created) {
    vis.fail("no WebGPU for the dots");
    return false;
  }
  created.setCount(particleCount(level, frameMs));
  void created.lost.then(() => {
    if (field !== created) return;
    if (lostBefore) {
      vis.fail("the dots' device was lost twice");
      return;
    }
    lostBefore = true;
    void mount();
  });
  hook.device?.(created.device);
  canvas = made;
  field = created;
  made.dataset.visualizerStyle = "particles_hd";
  made.dataset.inks = colorsSaid(inks);
  document.body.append(made);
  tell();
  return true;
};

vis.onFrame(
  (music) => {
    const drawing = field;
    if (!drawing || !canvas) return false;
    const from = performance.now();
    // WebGPU takes frames faster than a slow card draws them, and the
    // picture would fall ever further behind the music: no frame is drawn
    // on top of one that is not drawn yet. The frames then come late, and
    // the watch gives the card fewer dots.
    if (sent > 0 && from - sent < LONGEST_WAIT_MS) return false;
    const dt = music.dt;
    // What sounds while the music is paused is the analyser's memory of it.
    const playing = music.playing;
    const bass = playing ? music.bass : 0;
    const now = colors();
    if (inksFrom !== now) {
      inksFrom = now;
      inks = fluidColors(now);
      canvas.dataset.inks = colorsSaid(inks);
    }
    fillPalette(turnColors(shown, inks, COLOR_TURN * Math.min(1, dt)), palette, 4);
    const frame = musicOf({
      dt,
      beat: music.beat,
      bands: [bass, playing ? music.mid : 0, playing ? music.high : 0],
    });
    drawing.draw(frame, palette);
    canvas.dataset.level = bass.toFixed(3);
    canvas.dataset.shape = `${frame.from}>${frame.to}`;
    if (music.beat) canvas.dataset.beats = String(++beats);
    // The card says when it is done, later: what frames cost is what the last few took.
    sent = from;
    const made = canvas;
    void drawing
      .drawn()
      .then(() => {
        if (field !== drawing) return;
        costs.push(performance.now() - from);
        if (costs.length > COSTS_KEPT) costs.shift();
        if (hook.timed) made.dataset.cost = costs.at(-1)!.toFixed(2);
      })
      .catch(() => {})
      .finally(() => {
        if (sent === from) sent = 0;
      });
  },
  { cost: () => (costs.length > 0 ? Math.min(...costs) : null) },
);

// The dots are made once the television has said how quick the card is.
vis.on("init", (init) => {
  if (mounts > 0) return;
  frameMs = init.measuredFrameMs;
  level = init.quality;
  void mount().then((made) => {
    if (made) vis.ready();
  });
});
