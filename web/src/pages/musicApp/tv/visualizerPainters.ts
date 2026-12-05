import { rgbCss, type Rgb } from "./coverColors";

// The canvas styles of the visualizer. Each is a painter: a function that
// draws one frame from what the analyser heard. They are written for a
// television's small processor: a canvas of a quarter of the screen's pixels
// that the browser stretches, a few dozen shapes a frame, and glow made of
// wider, fainter strokes rather than of blur.

export interface VisualizerFrame {
  draw: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** The spectrum, a byte a bin. */
  levels: Uint8Array;
  /** The waveform, a byte a sample, 128 at rest. */
  wave: Uint8Array;
  /** How loud the low end is, 0 to 1. */
  bass: number;
  now: number;
  /** The cover's colours: two at least. */
  colors: readonly Rgb[];
}
export type VisualizerPainter = (frame: VisualizerFrame) => void;

export type CanvasVisualizerStyle = "bars" | "ring" | "waveform" | "particles";

/** The canvas each style draws on: its pixels, and the class that places it. */
export const VISUALIZER_CANVASES: Record<
  CanvasVisualizerStyle,
  { width: number; height: number; className: string }
> = {
  bars: { width: 960, height: 270, className: "tv-visualizer" },
  ring: { width: 540, height: 540, className: "tv-visualizer tv-visualizer-ring" },
  waveform: { width: 960, height: 540, className: "tv-visualizer tv-visualizer-full" },
  particles: { width: 960, height: 540, className: "tv-visualizer tv-visualizer-full" },
};

/** The share of the spectrum drawn: the top is near silent in most music. */
const USED_SPECTRUM = 0.72;

/** The spectrum as `count` bands, each 0 to 1. */
function bands(levels: Uint8Array, count: number, into: Float32Array): Float32Array {
  const step = (levels.length * USED_SPECTRUM) / count;
  for (let band = 0; band < count; band++) {
    let sum = 0;
    const from = Math.floor(band * step);
    const to = Math.max(from + 1, Math.floor((band + 1) * step));
    for (let bin = from; bin < to; bin++) sum += levels[bin]!;
    into[band] = sum / (to - from) / 255;
  }
  return into;
}

/** The colour `at` (0 to 1) of the way round the colours, back to the first. */
function colorAround(colors: readonly Rgb[], at: number): Rgb {
  const place = (((at % 1) + 1) % 1) * colors.length;
  const from = colors[Math.floor(place) % colors.length]!;
  const to = colors[(Math.floor(place) + 1) % colors.length]!;
  const mix = place - Math.floor(place);
  return [
    Math.round(from[0] + (to[0] - from[0]) * mix),
    Math.round(from[1] + (to[1] - from[1]) * mix),
    Math.round(from[2] + (to[2] - from[2]) * mix),
  ];
}

const BARS = 48;

/** White bars along the bottom. */
function barsPainter(): VisualizerPainter {
  const heights = new Float32Array(BARS);
  return ({ draw, width, height, levels }) => {
    draw.clearRect(0, 0, width, height);
    bands(levels, BARS, heights);
    const slot = width / BARS;
    draw.fillStyle = "rgba(255, 255, 255, 0.82)";
    for (let bar = 0; bar < BARS; bar++) {
      const level = heights[bar]!;
      const barHeight = Math.max(2, level * level * height);
      draw.fillRect(bar * slot + slot * 0.18, height - barHeight, slot * 0.64, barHeight);
    }
  };
}

/** The bands of half the ring; the other half mirrors them. */
const RING_BANDS = 40;
/** Where the ring's bars start and how far they reach, as shares of the canvas: the cover fills the middle half. */
const RING_INNER = 0.285;
const RING_REACH = 0.2;

/** The spectrum as bars in a circle round the cover, the low end at the top, in the cover's colours. */
function ringPainter(): VisualizerPainter {
  const heights = new Float32Array(RING_BANDS);
  let colorsOf: readonly Rgb[] | null = null;
  let strokes: string[] = [];
  return ({ draw, width, height, levels, bass, colors }) => {
    if (colorsOf !== colors) {
      colorsOf = colors;
      strokes = Array.from({ length: RING_BANDS * 2 }, (_, bar) =>
        rgbCss(colorAround(colors, bar / (RING_BANDS * 2))),
      );
    }
    draw.clearRect(0, 0, width, height);
    bands(levels, RING_BANDS, heights);
    const size = Math.min(width, height);
    const inner = size * RING_INNER * (1 + bass * 0.035);
    const count = RING_BANDS * 2;
    draw.lineCap = "round";
    draw.lineWidth = ((2 * Math.PI * inner) / count) * 0.56;
    for (let bar = 0; bar < count; bar++) {
      const level = heights[bar < RING_BANDS ? bar : count - 1 - bar]!;
      const outer = inner + Math.max(0.004, level * level * RING_REACH) * size;
      const angle = ((bar + 0.5) / count) * 2 * Math.PI - Math.PI / 2;
      const x = Math.cos(angle);
      const y = Math.sin(angle);
      draw.strokeStyle = strokes[bar]!;
      draw.globalAlpha = 0.55 + level * 0.45;
      draw.beginPath();
      draw.moveTo(width / 2 + x * inner, height / 2 + y * inner);
      draw.lineTo(width / 2 + x * outer, height / 2 + y * outer);
      draw.stroke();
    }
    draw.globalAlpha = 1;
  };
}

/** The points of the waveform's line, and the passes that make it glow: width and strength. */
const WAVE_POINTS = 240;
const WAVE_PASSES: readonly [number, number][] = [
  [18, 0.1],
  [9, 0.22],
  [3, 1],
];

/** One line across the screen that follows the sound, as on an oscilloscope. */
function waveformPainter(): VisualizerPainter {
  let colorsOf: readonly Rgb[] | null = null;
  let stroke: CanvasGradient | null = null;
  return ({ draw, width, height, wave, colors }) => {
    if (colorsOf !== colors || !stroke) {
      colorsOf = colors;
      stroke = draw.createLinearGradient(0, 0, width, 0);
      const stops = [...colors, colors[0]!];
      stops.forEach((color, index) =>
        stroke!.addColorStop(index / (stops.length - 1), rgbCss(color)),
      );
    }
    draw.clearRect(0, 0, width, height);
    // Start where the wave rises through rest, so that a steady tone stands still.
    const span = wave.length >> 1;
    let start = 0;
    for (let i = 1; i < span; i++) {
      if (wave[i - 1]! < 128 && wave[i]! >= 128) {
        start = i;
        break;
      }
    }
    draw.beginPath();
    for (let point = 0; point <= WAVE_POINTS; point++) {
      const sample = wave[start + Math.floor((point / WAVE_POINTS) * (span - 1))]!;
      const x = (point / WAVE_POINTS) * width;
      const y = height / 2 + ((sample - 128) / 128) * height * 0.4;
      if (point === 0) draw.moveTo(x, y);
      else draw.lineTo(x, y);
    }
    draw.lineJoin = "round";
    draw.lineCap = "round";
    draw.strokeStyle = stroke;
    draw.globalCompositeOperation = "lighter";
    for (const [lineWidth, alpha] of WAVE_PASSES) {
      draw.lineWidth = lineWidth;
      draw.globalAlpha = alpha;
      draw.stroke();
    }
    draw.globalAlpha = 1;
    draw.globalCompositeOperation = "source-over";
  };
}

const PARTICLES = 110;
/** A bass hit is a low end this much above what it has been, this loud at least, this long after the last. */
const HIT_RATIO = 1.3;
const HIT_FLOOR = 0.3;
const HIT_GAP_MS = 220;

/** Dots in the cover's colours that drift, and scatter from the middle when the bass hits. */
function particlesPainter(): VisualizerPainter {
  // Places are shares of the canvas; speeds are shares of it a second.
  const x = new Float32Array(PARTICLES);
  const y = new Float32Array(PARTICLES);
  const driftX = new Float32Array(PARTICLES);
  const driftY = new Float32Array(PARTICLES);
  const burstX = new Float32Array(PARTICLES);
  const burstY = new Float32Array(PARTICLES);
  const radius = new Float32Array(PARTICLES);
  for (let i = 0; i < PARTICLES; i++) {
    x[i] = Math.random();
    y[i] = Math.random();
    const angle = Math.random() * 2 * Math.PI;
    const speed = 0.006 + Math.random() * 0.014;
    driftX[i] = Math.cos(angle) * speed;
    driftY[i] = Math.sin(angle) * speed;
    radius[i] = 1.2 + Math.random() * 2.6;
  }
  let before = 0;
  let usual = 0;
  let hitAt = 0;
  let flash = 0;
  return ({ draw, width, height, bass, now, colors }) => {
    const dt = before === 0 ? 0 : Math.min(0.1, (now - before) / 1000);
    before = now;
    if (bass > usual * HIT_RATIO + 0.03 && bass > HIT_FLOOR && now - hitAt > HIT_GAP_MS) {
      hitAt = now;
      flash = 1;
      const force = 0.1 + bass * 0.22;
      for (let i = 0; i < PARTICLES; i++) {
        const dx = x[i]! - 0.5;
        const dy = y[i]! - 0.5;
        const away = Math.hypot(dx, dy) || 1;
        const push = force * (0.5 + Math.random());
        burstX[i] = burstX[i]! + (dx / away) * push;
        burstY[i] = burstY[i]! + (dy / away) * push;
      }
    }
    usual += (bass - usual) * 0.07;
    flash *= Math.exp(-dt * 5);
    const slow = Math.exp(-dt * 2.4);
    const stir = 1 + bass * 1.6;
    for (let i = 0; i < PARTICLES; i++) {
      burstX[i] = burstX[i]! * slow;
      burstY[i] = burstY[i]! * slow;
      x[i] = x[i]! + (driftX[i]! * stir + burstX[i]!) * dt;
      y[i] = y[i]! + (driftY[i]! * stir + burstY[i]!) * dt;
      // A dot that leaves the screen starts again somewhere on it, at its
      // own pace: the hits would otherwise sweep the middle empty.
      if (x[i]! < -0.02 || x[i]! > 1.02 || y[i]! < -0.02 || y[i]! > 1.02) {
        x[i] = Math.random();
        y[i] = Math.random();
        burstX[i] = 0;
        burstY[i] = 0;
      }
    }

    draw.clearRect(0, 0, width, height);
    const swell = 1 + flash * 0.7 + bass * 0.4;
    // One path a colour and pass: a faint wide dot under each, then the dot.
    for (const [spread, alpha] of [
      [2.6, 0.14],
      [1, 0.9],
    ] as const) {
      draw.globalAlpha = alpha;
      for (let color = 0; color < colors.length; color++) {
        draw.fillStyle = rgbCss(colors[color]!);
        draw.beginPath();
        for (let i = color; i < PARTICLES; i += colors.length) {
          const px = x[i]! * width;
          const py = y[i]! * height;
          const size = radius[i]! * swell * spread;
          draw.moveTo(px + size, py);
          draw.arc(px, py, size, 0, 2 * Math.PI);
        }
        draw.fill();
      }
    }
    draw.globalAlpha = 1;
  };
}

export function createVisualizerPainter(style: CanvasVisualizerStyle): VisualizerPainter {
  switch (style) {
    case "bars":
      return barsPainter();
    case "ring":
      return ringPainter();
    case "waveform":
      return waveformPainter();
    case "particles":
      return particlesPainter();
  }
}
