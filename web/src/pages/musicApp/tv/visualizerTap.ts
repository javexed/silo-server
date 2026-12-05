import type { CapturingAudio } from "./visualizerSupport";

// The audio element is listened to through a stream captured from it, into
// nodes that end nowhere: the element goes on playing through its own output,
// so a browser that cannot do this, or will not for a stream from another
// origin, only loses the picture.

export interface VisualizerTap {
  context: AudioContext;
  /** The element's sound, whichever track of the queue it plays: what a visualizer listens to. */
  bus: GainNode;
  analyser: AnalyserNode;
}

interface Tap extends VisualizerTap {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode | null;
  connect: () => void;
}

// One tap for an element, kept while the element lives: a browser allows a
// handful of audio contexts.
const taps = new WeakMap<HTMLAudioElement, Tap>();

export function visualizerTapOf(audio: CapturingAudio): VisualizerTap | null {
  const existing = taps.get(audio);
  if (existing) return existing;
  try {
    const stream = audio.captureStream!();
    const context = new AudioContext();
    const bus = context.createGain();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.82;
    bus.connect(analyser);
    const tap: Tap = {
      context,
      bus,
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
          tap.source.connect(bus);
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

/** The analyser's level below which the low end counts as silent. */
const BASS_FLOOR = 0.45;

/**
 * How loud the low end is, 0 to 1: the bins up to about 250 Hz, without the
 * lowest. The analyser's bytes are decibels, in which loud music sits near
 * the top all the time, so they are spread out again: a kick stands well
 * above the bass line under it.
 */
export function bassLevel(levels: Uint8Array, sampleRate: number): number {
  const binHz = sampleRate / (levels.length * 2);
  const to = Math.min(levels.length, Math.max(2, Math.ceil(250 / binHz) + 1));
  let sum = 0;
  for (let bin = 1; bin < to; bin++) sum += levels[bin]!;
  const level = sum / (to - 1) / 255;
  return Math.pow(Math.max(0, level - BASS_FLOOR) / (1 - BASS_FLOOR), 2.2);
}
