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
import { flythroughFlight, flythroughLines, SPECTRUM_BINS, spectrumBins } from "./flythroughFlight";
import { createFlythrough, type Flythrough } from "./flythroughGl";

// Flythrough, for a graphics card that can draw it: a slow flight down a
// tunnel in the cover's colours whose wall the spectrum shapes
// (flythroughFlight.ts), every frame the television sends; paused, it glides
// on a moment and stands. It is worked out at 1080 lines at most and
// stretched to the screen; the television's watch steps it to fewer. A lost
// picture is made once more; lost again, the pack says it failed.

/** How fast the colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;

const vis = siloVis();
const colors = trackColors(vis);
const timed = packTestHook().timed === true;
const spectrum = new Uint8Array(SPECTRUM_BINS);
const palette = new Float32Array(3 * PALETTE_COLORS);
const flightOf = flythroughFlight();
const shown: Rgb[] = [];
let inks: readonly Rgb[] = fluidColors([]);
let inksFrom: readonly Rgb[] | null = null;
let canvas: HTMLCanvasElement | null = null;
let flight: Flythrough | null = null;
let level = 0;
let lostBefore = false;
let beats = 0;

const sized = () => {
  const ratio = pixelRatio(vis);
  const lines = window.innerHeight * ratio;
  return fullCanvasSize(window.innerWidth * ratio, lines, flythroughLines(level, lines));
};
const toQuality = (next: number) => {
  level = next;
  if (!canvas) return;
  Object.assign(canvas, sized());
  canvas.dataset.quality = String(level);
};
// The frame may have had no size yet when this script ran: by "init" it has.
vis.on("init", (init) => toQuality(init.quality));
vis.on("quality", toQuality);
// Another size of screen or window: the same flight on a canvas of that size.
vis.on("size", () => {
  const size = sized();
  if (canvas && (size.width !== canvas.width || size.height !== canvas.height)) {
    Object.assign(canvas, size);
  }
});

const lost = (event: Event) => {
  event.preventDefault();
  if (lostBefore) {
    vis.fail("the flight's picture was lost twice");
    return;
  }
  lostBefore = true;
  mount();
};
const unmount = () => {
  canvas?.removeEventListener("webglcontextlost", lost);
  flight?.dispose();
  canvas?.remove();
  canvas = null;
  flight = null;
};
const mount = (): boolean => {
  unmount();
  // A canvas of its own each time: a lost context does not come back to its canvas.
  const made = document.createElement("canvas");
  Object.assign(made, sized());
  const created = createFlythrough(made);
  if (!created) {
    vis.fail("no flight on this card");
    return false;
  }
  canvas = made;
  flight = created;
  made.dataset.visualizerStyle = "flythrough";
  made.dataset.quality = String(level);
  made.dataset.inks = colorsSaid(inks);
  made.addEventListener("webglcontextlost", lost);
  document.body.append(made);
  return true;
};

vis.onFrame(
  (music) => {
    if (!flight || !canvas) return false;
    const from = performance.now();
    const dt = music.dt;
    // What sounds while the music is paused is the analyser's memory of it.
    const playing = music.playing;
    const bass = playing ? music.bass : 0;
    if (playing) spectrumBins(music.spectrum, vis.state.init?.audio.sampleRate ?? 48000, spectrum);
    else spectrum.fill(0);
    const now = colors();
    if (inksFrom !== now) {
      inksFrom = now;
      inks = fluidColors(now);
      canvas.dataset.inks = colorsSaid(inks);
    }
    fillPalette(turnColors(shown, inks, COLOR_TURN * Math.min(1, dt)), palette, 3);
    const flown = flightOf({
      dt,
      beat: music.beat,
      bands: [bass, playing ? music.mid : 0, playing ? music.high : 0],
    });
    flight.draw(flown, palette, spectrum);
    canvas.dataset.level = bass.toFixed(3);
    canvas.dataset.way = flown.way.toFixed(2);
    if (music.beat) canvas.dataset.beats = String(++beats);
    if (timed) {
      flight.finish();
      canvas.dataset.cost = (performance.now() - from).toFixed(2);
    }
  },
  { finish: () => flight?.finish() },
);

if (mount()) vis.ready();
