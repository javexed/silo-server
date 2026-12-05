import { useEffect, useRef, type RefObject } from "react";

import {
  aurora2dPainter,
  AURORA_2D_SIZE,
  AURORA_BLOBS,
  AURORA_GL_SIZE,
  auroraGlPainter,
  type AuroraPainter,
} from "./auroraPainters";
import type { Rgb } from "./coverColors";
import { runVisualizerFrames } from "./visualizerLoop";
import type { CapturingAudio } from "./visualizerSupport";
import { bassLevel, visualizerTapOf } from "./visualizerTap";

/** Drawn this often: nothing in it moves fast enough to show more. */
const FRAME_MS = 1000 / 20;
/** How fast the blobs swell with the low end and settle again, a frame. */
const SWELL_RISE = 0.12;
const SWELL_FALL = 0.035;
/** How much a beat that stands out of the low end counts over the low end itself. */
const SWELL_BEAT = 2.5;
/** How fast the colours go over to those of another cover, a frame. */
const COLOR_TURN = 0.035;

/**
 * A cover's colour for a whole screen of it: the cover's colours are raised
 * to draw lines with on black, which is pale by the square metre, so the
 * colour is made stronger and a little darker.
 */
function deepen(color: Rgb): Rgb {
  const grey = (color[0] + color[1] + color[2]) / 3;
  const channel = (value: number) => Math.max(0, Math.min(255, grey + (value - grey) * 1.8)) * 0.86;
  return [channel(color[0]), channel(color[1]), channel(color[2])];
}

/**
 * Aurora across the ambient view (auroraPainters.ts), as a style of its own
 * and behind the lyric video, which says so in `styleName`. The colours go
 * over to a new cover's slowly.
 */
export default function TvAurora({
  audioRef,
  colors,
  styleName,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  colors: readonly Rgb[];
  styleName: "aurora" | "lyric_video";
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const colorsRef = useRef(colors);
  useEffect(() => {
    colorsRef.current = colors;
  }, [colors]);
  // The style it is drawn for is its canvas's name; the picture is the same.
  const nameRef = useRef(styleName);
  useEffect(() => {
    nameRef.current = styleName;
    const canvas = hostRef.current?.querySelector("canvas");
    if (canvas) canvas.dataset.visualizerStyle = styleName;
  }, [styleName]);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const host = hostRef.current;
    if (!audio || !host) return;
    const tap = visualizerTapOf(audio);
    if (!tap) return;
    void tap.context.resume().catch(() => {});

    // A canvas of this effect's own, as Milkdrop's: a canvas that was asked
    // for WebGL in vain gives no other context.
    let canvas: HTMLCanvasElement;
    let paint: AuroraPainter | null = null;
    let stop = () => {};
    const shown: Rgb[] = [];
    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    let seconds = Math.random() * 600;
    let last = 0;
    let swell = 0;
    let usual = 0;
    const frame = (now: number) => {
      seconds += last > 0 ? Math.min(0.2, (now - last) / 1000) : 0;
      last = now;
      tap.analyser.getByteFrequencyData(levels);
      const bass = bassLevel(levels, tap.context.sampleRate);
      // A steady bass line holds the blobs a little swollen; a beat above it moves them.
      usual += (bass - usual) * 0.04;
      const heard = Math.min(1, bass * 0.5 + Math.max(0, bass - usual) * SWELL_BEAT);
      swell += (heard - swell) * (heard > swell ? SWELL_RISE : SWELL_FALL);
      const wanted = colorsRef.current;
      for (let blob = 0; blob < AURORA_BLOBS; blob++) {
        const to = deepen(wanted[blob % wanted.length]!);
        const from = shown[blob] ?? to;
        shown[blob] = [
          from[0] + (to[0] - from[0]) * COLOR_TURN,
          from[1] + (to[1] - from[1]) * COLOR_TURN,
          from[2] + (to[2] - from[2]) * COLOR_TURN,
        ];
      }
      paint?.(seconds, swell, shown);
      canvas.dataset.level = swell.toFixed(3);
    };
    const lost = () => mount(false);
    const unmount = () => {
      stop();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.getContext("webgl")?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
    const mount = (webgl: boolean) => {
      if (paint) unmount();
      canvas = document.createElement("canvas");
      Object.assign(canvas, webgl ? AURORA_GL_SIZE : AURORA_2D_SIZE);
      paint = webgl ? auroraGlPainter(canvas) : aurora2dPainter(canvas);
      if (!paint && webgl) {
        mount(false);
        return;
      }
      canvas.className = "tv-visualizer tv-visualizer-full";
      canvas.dataset.visualizerStyle = nameRef.current;
      canvas.dataset.renderer = webgl ? "webgl" : "2d";
      canvas.setAttribute("aria-hidden", "true");
      canvas.addEventListener("webglcontextlost", lost);
      host.append(canvas);
      last = 0;
      stop = runVisualizerFrames(audio, canvas, frame, { frameMs: FRAME_MS });
    };
    mount(true);
    return unmount;
  }, [audioRef]);

  return <div ref={hostRef} className="tv-aurora" />;
}
