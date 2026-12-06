import { useEffect, useRef, type RefObject } from "react";

import type { Rgb } from "./coverColors";
import { bandLevel, fluidColors } from "./fluidSplats";
import {
  FLYTHROUGH_LEVELS,
  flythroughFlight,
  flythroughLines,
  SPECTRUM_BINS,
  spectrumBins,
} from "./flythroughFlight";
import { createFlythrough, type Flythrough } from "./flythroughGl";
import {
  colorsSaid,
  fillPalette,
  fullCanvasSize,
  MIDDLE_HZ,
  PALETTE_COLORS,
  TOP_HZ,
  turnColors,
} from "./fullStyleParts";
import { giveUpFullGraphics, graphicsTestHook, qualityGuard } from "./graphicsTier";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpFlythrough, type CapturingAudio } from "./visualizerSupport";
import { bassLevel, beatDetector, lowPower, visualizerTapOf } from "./visualizerTap";

// Flythrough, for a graphics card that can draw it (graphicsTier.ts): this
// file and its shader are a chunk of their own, fetched when the style is
// first chosen.

/** How fast the colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;

/**
 * Flythrough across the ambient view: a slow flight down a tunnel in the
 * cover's colours whose wall the spectrum shapes (flythroughFlight.ts), every
 * frame the browser offers while the music plays and the page shows; paused,
 * it glides on a moment and stands. It is worked out at 1080 lines at most
 * and stretched to the screen; a card that does not keep up gets fewer, and
 * in the end the screen its light styles. A lost picture is made once more;
 * lost again, or not to be had, Flythrough is given up and the view draws
 * another style.
 */
export default function TvFlythrough({
  audioRef,
  colors,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  colors: readonly Rgb[];
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  // The colours as Fluid's inks are: strong, dark, and none of them grey.
  const colorsRef = useRef<readonly Rgb[]>([]);
  useEffect(() => {
    colorsRef.current = fluidColors(colors);
    const canvas = hostRef.current?.querySelector("canvas");
    if (canvas) canvas.dataset.inks = colorsSaid(colorsRef.current);
  }, [colors]);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const host = hostRef.current;
    if (!audio || !host) return;
    const tap = visualizerTapOf(audio);
    if (!tap) {
      giveUpFlythrough();
      return;
    }
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    const decibels = new Float32Array(tap.beats.frequencyBinCount);
    const spectrum = new Uint8Array(SPECTRUM_BINS);
    const palette = new Float32Array(3 * PALETTE_COLORS);
    const heardBeat = beatDetector();
    const flightOf = flythroughFlight();
    const timed = graphicsTestHook().timed === true;
    const shown: Rgb[] = [];
    let canvas: HTMLCanvasElement | null = null;
    let flight: Flythrough | null = null;
    let stop = () => {};
    let level = 0;
    let last = 0;
    let lostBefore = false;

    const sized = () => {
      const ratio = window.devicePixelRatio || 1;
      const lines = host.clientHeight * ratio;
      return fullCanvasSize(host.clientWidth * ratio, lines, flythroughLines(level, lines));
    };
    // A card that does not keep up: fewer lines, and after the fewest the
    // light styles, unless the full ones were asked for by hand.
    const guard = qualityGuard(FLYTHROUGH_LEVELS, (next) => {
      if (next === null) {
        giveUpFullGraphics();
        return;
      }
      level = next;
      if (!canvas) return;
      Object.assign(canvas, sized());
      canvas.dataset.quality = String(level);
    });

    const frame = (now: number) => {
      if (!flight || !canvas) return;
      const from = performance.now();
      const dt = last > 0 ? (now - last) / 1000 : 1 / 60;
      last = now;
      tap.analyser.getByteFrequencyData(levels);
      tap.beats.getFloatFrequencyData(decibels);
      const rate = tap.context.sampleRate;
      // What sounds while the audio is paused is the analyser's memory of it.
      const playing = !audio.paused;
      const beat = playing && heardBeat(lowPower(decibels, rate), now);
      const bass = playing ? bassLevel(levels, rate) : 0;
      if (playing) spectrumBins(levels, rate, spectrum);
      else spectrum.fill(0);
      const wanted = colorsRef.current.length > 0 ? colorsRef.current : fluidColors([]);
      fillPalette(turnColors(shown, wanted, COLOR_TURN * Math.min(1, dt)), palette, 3);
      const flown = flightOf({
        dt,
        beat,
        bands: [
          bass,
          playing ? bandLevel(levels, rate, ...MIDDLE_HZ) : 0,
          playing ? bandLevel(levels, rate, ...TOP_HZ) : 0,
        ],
      });
      flight.draw(flown, palette, spectrum);
      canvas.dataset.level = bass.toFixed(3);
      canvas.dataset.way = flown.way.toFixed(2);
      if (beat) canvas.dataset.beats = String(Number(canvas.dataset.beats ?? 0) + 1);
      const cost = () => {
        flight?.finish();
        return performance.now() - from;
      };
      if (timed) canvas.dataset.cost = cost().toFixed(2);
      guard(now, cost);
    };

    const lost = (event: Event) => {
      event.preventDefault();
      if (lostBefore) {
        giveUpFlythrough();
        return;
      }
      lostBefore = true;
      mount();
    };
    const unmount = () => {
      stop();
      stop = () => {};
      canvas?.removeEventListener("webglcontextlost", lost);
      flight?.dispose();
      canvas?.remove();
      canvas = null;
      flight = null;
    };
    const mount = () => {
      unmount();
      // A canvas of this effect's own, as Fluid's: a lost context does not come back to its canvas.
      const made = document.createElement("canvas");
      Object.assign(made, sized());
      const created = createFlythrough(made);
      if (!created) {
        giveUpFlythrough();
        return;
      }
      canvas = made;
      flight = created;
      made.className = "tv-visualizer tv-visualizer-full";
      made.dataset.visualizerStyle = "flythrough";
      made.dataset.quality = String(level);
      made.dataset.inks = colorsSaid(colorsRef.current);
      made.setAttribute("aria-hidden", "true");
      made.addEventListener("webglcontextlost", lost);
      host.append(made);
      last = 0;
      stop = runVisualizerFrames(audio, made, frame, { frameMs: 0 });
    };
    mount();
    // Another size of screen or window: the same flight on a canvas of that size.
    const resize = new ResizeObserver(() => {
      const size = sized();
      if (canvas && (size.width !== canvas.width || size.height !== canvas.height)) {
        Object.assign(canvas, size);
      }
    });
    resize.observe(host);
    return () => {
      resize.disconnect();
      unmount();
    };
  }, [audioRef]);

  return <div ref={hostRef} className="tv-flythrough" />;
}
