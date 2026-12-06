import { useEffect, useRef, type RefObject } from "react";

import type { Rgb } from "./coverColors";
import { bandLevel, fluidColors } from "./fluidSplats";
import {
  colorsSaid,
  fillPalette,
  fullCanvasSize,
  MIDDLE_HZ,
  PALETTE_COLORS,
  TOP_HZ,
  turnColors,
} from "./fullStyleParts";
import {
  giveUpFullGraphics,
  graphicsTestHook,
  measuredFrameMs,
  qualityGuard,
} from "./graphicsTier";
import { PARTICLE_LEVELS, particleCount, particleMusic } from "./particleField";
import { createParticleField, type ParticleField } from "./particleGpu";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpParticlesHd, type CapturingAudio } from "./visualizerSupport";
import { bassLevel, beatDetector, lowPower, visualizerTapOf } from "./visualizerTap";

// Particles HD, for a graphics card that can draw it and a browser with
// WebGPU on that card (graphicsTier.ts): this file and its shaders are a
// chunk of their own, fetched when the style is first chosen.

/** How fast the colours go over to those of another cover, a second. */
const COLOR_TURN = 0.9;
/** What a frame cost is the least of this many measured last: one that waited for the page is not the card's. */
const COSTS_KEPT = 5;
/** A frame the card has not said it has drawn is waited for this long; then the next is sent all the same. */
const LONGEST_WAIT_MS = 1000;

/**
 * Particles HD across the ambient view: up to a million dots in the cover's
 * colours that gather in shapes and are stirred by the music
 * (particleField.ts), every frame the browser offers while the music plays
 * and the page shows; paused, they drift on a moment and stand. A card that
 * does not keep up gets half the dots, twice, and in the end the screen its
 * light styles. A lost device is asked for once more; lost again, or not to
 * be had, the style is given up and the view draws another.
 */
export default function TvParticlesHd({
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
      giveUpParticlesHd();
      return;
    }
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    const decibels = new Float32Array(tap.beats.frequencyBinCount);
    const palette = new Float32Array(4 * PALETTE_COLORS);
    const heardBeat = beatDetector();
    const musicOf = particleMusic();
    const hook = graphicsTestHook();
    const frameMs = measuredFrameMs();
    const most = particleCount(0, frameMs);
    const shown: Rgb[] = [];
    const costs: number[] = [];
    let canvas: HTMLCanvasElement | null = null;
    let field: ParticleField | null = null;
    let stop = () => {};
    let level = 0;
    let last = 0;
    // When the frame the card is still drawing was sent; 0 once it has said it is done.
    let sent = 0;
    let mounts = 0;
    let lostBefore = false;
    let gone = false;

    const sized = () => {
      const ratio = window.devicePixelRatio || 1;
      return fullCanvasSize(host.clientWidth * ratio, host.clientHeight * ratio);
    };
    const tell = () => {
      if (!canvas) return;
      canvas.dataset.quality = String(level);
      canvas.dataset.count = String(particleCount(level, frameMs));
    };
    // A card that does not keep up: half the dots, and after the fewest the
    // light styles, unless the full ones were asked for by hand.
    const guard = qualityGuard(PARTICLE_LEVELS, (next) => {
      if (next === null) {
        giveUpFullGraphics();
        return;
      }
      level = next;
      field?.setCount(particleCount(level, frameMs));
      costs.length = 0;
      tell();
    });

    const frame = (now: number) => {
      const drawing = field;
      if (!drawing || !canvas) return false;
      const from = performance.now();
      // WebGPU takes frames faster than a slow card draws them, and the
      // picture would fall ever further behind the music: no frame is sent
      // on top of one that is not drawn yet. The frames then come late, and
      // the watch gives the card fewer dots.
      if (sent > 0 && from - sent < LONGEST_WAIT_MS) return false;
      const dt = last > 0 ? (now - last) / 1000 : 1 / 60;
      last = now;
      tap.analyser.getByteFrequencyData(levels);
      tap.beats.getFloatFrequencyData(decibels);
      const rate = tap.context.sampleRate;
      // What sounds while the audio is paused is the analyser's memory of it.
      const playing = !audio.paused;
      const beat = playing && heardBeat(lowPower(decibels, rate), now);
      const bass = playing ? bassLevel(levels, rate) : 0;
      const wanted = colorsRef.current.length > 0 ? colorsRef.current : fluidColors([]);
      fillPalette(turnColors(shown, wanted, COLOR_TURN * Math.min(1, dt)), palette, 4);
      const music = musicOf({
        dt,
        beat,
        bands: [
          bass,
          playing ? bandLevel(levels, rate, ...MIDDLE_HZ) : 0,
          playing ? bandLevel(levels, rate, ...TOP_HZ) : 0,
        ],
      });
      drawing.draw(music, palette);
      canvas.dataset.level = bass.toFixed(3);
      canvas.dataset.shape = `${music.from}>${music.to}`;
      if (beat) canvas.dataset.beats = String(Number(canvas.dataset.beats ?? 0) + 1);
      // The card says when it is done, later: the watch goes by what the last few frames took.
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
      guard(now, () => (costs.length > 0 ? Math.min(...costs) : 0));
      return true;
    };

    const unmount = () => {
      stop();
      stop = () => {};
      const had = field;
      field = null;
      had?.dispose();
      canvas?.remove();
      canvas = null;
      costs.length = 0;
      sent = 0;
    };
    const mount = async () => {
      unmount();
      const mine = ++mounts;
      // A canvas of this effect's own: a device that was lost does not come back to its canvas.
      const made = document.createElement("canvas");
      Object.assign(made, sized());
      const created = await createParticleField(made, most, { software: hook.softwareWebGpu });
      if (gone || mine !== mounts) {
        created?.dispose();
        return;
      }
      if (!created) {
        giveUpParticlesHd();
        return;
      }
      created.setCount(particleCount(level, frameMs));
      void created.lost.then(() => {
        if (field !== created) return;
        if (lostBefore) {
          giveUpParticlesHd();
          return;
        }
        lostBefore = true;
        void mount();
      });
      hook.device?.(created.device);
      canvas = made;
      field = created;
      made.className = "tv-visualizer tv-visualizer-full";
      made.dataset.visualizerStyle = "particles_hd";
      made.dataset.inks = colorsSaid(colorsRef.current);
      made.setAttribute("aria-hidden", "true");
      host.append(made);
      tell();
      last = 0;
      stop = runVisualizerFrames(audio, made, frame, { frameMs: 0 });
    };
    void mount();
    // Another size of screen or window: the same dots on a canvas of that size.
    const resize = new ResizeObserver(() => {
      const size = sized();
      if (canvas && field && (size.width !== canvas.width || size.height !== canvas.height)) {
        Object.assign(canvas, size);
        field.resize();
      }
    });
    resize.observe(host);
    return () => {
      gone = true;
      resize.disconnect();
      unmount();
    };
  }, [audioRef]);

  return <div ref={hostRef} className="tv-particles-hd" />;
}
