import { trackColors, waveBytes } from "./music";
import {
  createVisualizerPainter,
  VISUALIZER_CANVASES,
  type CanvasVisualizerStyle,
} from "./painters";
import { siloVis } from "./siloVis";

/**
 * Runs a 2D canvas pack: its painter on a canvas of its own size in `parent`
 * (before `before`),
 * a frame for each the television sends, thirty a second. The canvas says
 * for the browser checks how loud the spectrum was (`data-level`) and how
 * many beats it heard (`data-beats`).
 */
export function runCanvasPack(
  style: CanvasVisualizerStyle,
  parent: HTMLElement,
  before: Node | null = null,
): void {
  const vis = siloVis();
  const { width, height } = VISUALIZER_CANVASES[style];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.className = style;
  canvas.dataset.visualizerStyle = style;
  parent.insertBefore(canvas, before);
  const draw = canvas.getContext("2d");
  if (!draw) {
    vis.fail("no 2d canvas");
    return;
  }
  const colors = trackColors(vis);
  const wave = new Uint8Array(1024).fill(128);
  const paint = createVisualizerPainter(style);
  let beats = 0;
  vis.onFrame((music) => {
    if (style === "waveform") waveBytes(music.waveform, wave);
    paint({
      draw,
      width,
      height,
      levels: music.spectrum,
      wave,
      bass: music.bass,
      beat: music.beat,
      now: music.time,
      colors: colors(),
    });
    let peak = 0;
    for (const level of music.spectrum) if (level > peak) peak = level;
    canvas.dataset.level = String(peak);
    if (music.beat) canvas.dataset.beats = String(++beats);
  });
  vis.ready();
}
