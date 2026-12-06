import { useEffect, useRef, type RefObject } from "react";

import type { Rgb } from "./coverColors";
import {
  createFluidSim,
  fluidCanvasSize,
  FLUID_LEVELS,
  fluidQuality,
  type FluidSim,
} from "./fluidSim";
import { bandLevel, fluidColors, fluidGlow, fluidSplatter } from "./fluidSplats";
import { giveUpFullGraphics, graphicsTestHook, qualityGuard } from "./graphicsTier";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpFluid, type CapturingAudio } from "./visualizerSupport";
import { bassLevel, beatDetector, lowPower, visualizerTapOf } from "./visualizerTap";

// Fluid, for a graphics card that can draw it (graphicsTier.ts): this file
// and the simulation are a chunk of their own, fetched when the style is
// first chosen or the card is measured.

/** The fluid is worked out in steps of this long at most: a frame that came late is not a leap. */
const LONGEST_STEP = 1 / 20;
/** How fast the ink's colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;
/** The middle and the top of the sound, for the second and third brush. */
const MIDDLE_HZ = [250, 2000] as const;
const TOP_HZ = [2000, 8000] as const;

/** The inks, for whoever looks: each as the three of its colour. */
const inksOf = (inks: readonly Rgb[]) =>
  inks.map((ink) => ink.map((part) => Math.round(part)).join(",")).join(" ");

/**
 * Fluid across the ambient view: ink in the cover's colours, let into slow
 * water by the music (fluidSplats.ts), every frame the browser offers while
 * the music plays and the page shows. Paused, it flows on a moment and
 * stands. A card that does not keep up gets a coarser fluid, and in the end
 * the screen its light styles. A lost picture is made once more; lost again,
 * or not to be had, Fluid is given up and the view draws another style.
 */
export default function TvFluid({
  audioRef,
  colors,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  colors: readonly Rgb[];
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  // The inks, worked out once a cover.
  const colorsRef = useRef<readonly Rgb[]>([]);
  useEffect(() => {
    colorsRef.current = fluidColors(colors);
    const canvas = hostRef.current?.querySelector("canvas");
    if (canvas) canvas.dataset.inks = inksOf(colorsRef.current);
  }, [colors]);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const host = hostRef.current;
    if (!audio || !host) return;
    const tap = visualizerTapOf(audio);
    if (!tap) {
      giveUpFluid();
      return;
    }
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    const decibels = new Float32Array(tap.beats.frequencyBinCount);
    const heardBeat = beatDetector();
    const splatsOf = fluidSplatter();
    const glowOf = fluidGlow();
    const timed = graphicsTestHook().timed === true;
    const shown: Rgb[] = [];
    let canvas: HTMLCanvasElement | null = null;
    let sim: FluidSim | null = null;
    let stop = () => {};
    let level = 0;
    let last = 0;
    let lostBefore = false;

    const sized = () => {
      const ratio = window.devicePixelRatio || 1;
      return fluidCanvasSize(host.clientWidth * ratio, host.clientHeight * ratio);
    };
    const tell = () => {
      if (!canvas || !sim) return;
      const { sim: water, dye } = sim.sizes();
      canvas.dataset.quality = String(level);
      canvas.dataset.sim = water.join("x");
      canvas.dataset.dye = dye.join("x");
    };
    // A card that does not keep up: a coarser fluid, and after the coarsest
    // the light styles, unless the full ones were asked for by hand.
    const guard = qualityGuard(FLUID_LEVELS, (next) => {
      if (next === null) {
        giveUpFullGraphics();
        return;
      }
      level = next;
      if (canvas) sim?.setQuality(fluidQuality(level, canvas.height));
      tell();
    });

    const frame = (now: number) => {
      if (!sim || !canvas) return;
      const from = performance.now();
      const dt = last > 0 ? Math.min(LONGEST_STEP, (now - last) / 1000) : 1 / 60;
      last = now;
      tap.analyser.getByteFrequencyData(levels);
      tap.beats.getFloatFrequencyData(decibels);
      const rate = tap.context.sampleRate;
      // What sounds while the audio is paused is the analyser's memory of it.
      const playing = !audio.paused;
      const beat = playing && heardBeat(lowPower(decibels, rate), now);
      const bass = playing ? bassLevel(levels, rate) : 0;
      const wanted = colorsRef.current.length > 0 ? colorsRef.current : fluidColors([]);
      const turn = Math.min(1, COLOR_TURN * dt);
      for (let index = 0; index < wanted.length; index++) {
        const to = wanted[index]!;
        const from = shown[index] ?? to;
        shown[index] = [
          from[0] + (to[0] - from[0]) * turn,
          from[1] + (to[1] - from[1]) * turn,
          from[2] + (to[2] - from[2]) * turn,
        ];
      }
      shown.length = wanted.length;
      const splats = splatsOf({
        dt,
        beat,
        bands: [
          bass,
          playing ? bandLevel(levels, rate, ...MIDDLE_HZ) : 0,
          playing ? bandLevel(levels, rate, ...TOP_HZ) : 0,
        ],
        colors: shown,
      });
      for (const { x, y, dx, dy, color, radius } of splats) sim.splat(x, y, dx, dy, color, radius);
      sim.step(dt);
      sim.render(glowOf(dt, beat, bass));
      canvas.dataset.level = bass.toFixed(3);
      canvas.dataset.splats = String(Number(canvas.dataset.splats ?? 0) + splats.length);
      if (beat) canvas.dataset.beats = String(Number(canvas.dataset.beats ?? 0) + 1);
      const cost = () => {
        sim?.finish();
        return performance.now() - from;
      };
      // For the browser checks: what each frame took.
      if (timed) canvas.dataset.cost = cost().toFixed(2);
      guard(now, cost);
    };

    const lost = (event: Event) => {
      event.preventDefault();
      if (lostBefore) {
        giveUpFluid();
        return;
      }
      lostBefore = true;
      mount();
    };
    const unmount = () => {
      stop();
      stop = () => {};
      canvas?.removeEventListener("webglcontextlost", lost);
      sim?.dispose();
      canvas?.remove();
      canvas = null;
      sim = null;
    };
    const mount = () => {
      unmount();
      // A canvas of this effect's own, as Milkdrop's: a lost context does not come back to its canvas.
      const made = document.createElement("canvas");
      Object.assign(made, sized());
      const fluid = createFluidSim(made, fluidQuality(level, made.height));
      if (!fluid) {
        giveUpFluid();
        return;
      }
      canvas = made;
      sim = fluid;
      made.className = "tv-visualizer tv-visualizer-full";
      made.dataset.visualizerStyle = "fluid";
      made.dataset.inks = inksOf(colorsRef.current);
      made.setAttribute("aria-hidden", "true");
      made.addEventListener("webglcontextlost", lost);
      host.append(made);
      tell();
      last = 0;
      stop = runVisualizerFrames(audio, made, frame, { frameMs: 0 });
    };
    mount();
    // Another size of screen or window is another picture: the ink starts over.
    const resize = new ResizeObserver(() => {
      const size = sized();
      if (canvas && (size.width !== canvas.width || size.height !== canvas.height)) mount();
    });
    resize.observe(host);
    return () => {
      resize.disconnect();
      unmount();
    };
  }, [audioRef]);

  return <div ref={hostRef} className="tv-fluid" />;
}
