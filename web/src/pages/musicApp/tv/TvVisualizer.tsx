import { useEffect, useRef, type RefObject } from "react";

import { canVisualizeAudio, type CapturingAudio } from "./visualizerSupport";

// The sound as bars. The audio element is listened to through a stream
// captured from it, into an analyser that is connected to nothing: the
// element goes on playing through its own output, so a browser that cannot
// do this, or will not for a stream from another origin, only loses the bars.

const BARS = 48;
/** Frames are drawn this far apart: half a television's refresh is plenty. */
const FRAME_MS = 1000 / 30;

interface Tap {
  context: AudioContext;
  analyser: AnalyserNode;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode | null;
  connect: () => void;
}

// One tap for an element, kept while the element lives: a browser allows a
// handful of audio contexts.
const taps = new WeakMap<HTMLAudioElement, Tap>();

function tapOf(audio: CapturingAudio): Tap | null {
  const existing = taps.get(audio);
  if (existing) return existing;
  try {
    const stream = audio.captureStream!();
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;
    const tap: Tap = {
      context,
      analyser,
      stream,
      source: null,
      connect: () => {
        // The stream gets its audio track when the element has something to
        // play, and a new one with each track of the queue.
        tap.source?.disconnect();
        tap.source = null;
        if (stream.getAudioTracks().length > 0) {
          tap.source = context.createMediaStreamSource(stream);
          tap.source.connect(analyser);
        }
      },
    };
    stream.addEventListener("addtrack", tap.connect);
    stream.addEventListener("removetrack", tap.connect);
    tap.connect();
    taps.set(audio, tap);
    return tap;
  } catch {
    // A stream from another origin may not be captured.
    return null;
  }
}

/**
 * Draws the playing audio as bars along the bottom of the ambient view. It
 * draws while it is mounted and the page shows, about thirty times a second.
 */
export default function TvVisualizer({
  audioRef,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const canvas = canvasRef.current;
    if (!audio || !canvas || !canVisualizeAudio()) return;
    const tap = tapOf(audio);
    const draw = canvas.getContext("2d");
    if (!tap || !draw) return;
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    let frame = 0;
    let last = 0;
    const render = (now: number) => {
      frame = window.requestAnimationFrame(render);
      if (now - last < FRAME_MS || document.hidden) return;
      last = now;
      const { width, height } = canvas;
      draw.clearRect(0, 0, width, height);
      tap.analyser.getByteFrequencyData(levels);
      // The top of the spectrum is near silent in most music: leave it out.
      const used = Math.floor(levels.length * 0.72);
      const step = used / BARS;
      const slot = width / BARS;
      draw.fillStyle = "rgba(255, 255, 255, 0.82)";
      for (let bar = 0; bar < BARS; bar++) {
        let sum = 0;
        const from = Math.floor(bar * step);
        const to = Math.max(from + 1, Math.floor((bar + 1) * step));
        for (let bin = from; bin < to; bin++) sum += levels[bin]!;
        const level = sum / (to - from) / 255;
        const barHeight = Math.max(2, level * level * height);
        draw.fillRect(bar * slot + slot * 0.18, height - barHeight, slot * 0.64, barHeight);
      }
      canvas.dataset.level = String(Math.max(...levels));
    };
    frame = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(frame);
  }, [audioRef]);

  return (
    <canvas ref={canvasRef} className="tv-visualizer" width={960} height={270} aria-hidden="true" />
  );
}
