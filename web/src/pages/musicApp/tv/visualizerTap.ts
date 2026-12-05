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
  /** The same sound unsmoothed, for telling beats: the smoothing that steadies the pictures flattens a kick. */
  beats: AnalyserNode;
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
    const beats = context.createAnalyser();
    beats.fftSize = 1024;
    beats.smoothingTimeConstant = 0;
    bus.connect(beats);
    const tap: Tap = {
      context,
      bus,
      analyser,
      beats,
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

/** The top of the low end in which beats are told: the kick and the bass under it. */
const BEAT_TOP_HZ = 240;

/** The low end's power from an unsmoothed analyser's decibels: the bins up to 240 Hz, without the lowest. */
export function lowPower(decibels: Float32Array, sampleRate: number): number {
  const binHz = sampleRate / (decibels.length * 2);
  const to = Math.min(decibels.length - 1, Math.max(1, Math.floor(BEAT_TOP_HZ / binHz)));
  let power = 0;
  for (let bin = 1; bin <= to; bin++) power += Math.pow(10, decibels[bin]! / 10);
  return power;
}

/** A beat is a low end this many times its power over the last second, rising, and this long after the last. */
const BEAT_RATIO = 2.5;
const BEAT_MEMORY_MS = 1000;
const BEAT_GAP_MS = 300;
/** Below this the low end is too quiet to beat: about -60 dB a bin. */
const BEAT_FLOOR = 1e-6;

/**
 * Tells the beats in the low end's power, frame by frame. Measured on rock,
 * disco and pop tracks it hears 44 to 107 a minute, most a beat or two apart.
 */
export function beatDetector(): (power: number, now: number) => boolean {
  const heard: { at: number; power: number }[] = [];
  let sum = 0;
  let beatAt = -Infinity;
  return (power, now) => {
    while (heard.length > 0 && now - heard[0]!.at > BEAT_MEMORY_MS) sum -= heard.shift()!.power;
    const before = heard.at(-1)?.power ?? power;
    const usual = heard.length > 0 ? sum / heard.length : power;
    const beat =
      heard.length > 0 &&
      power > BEAT_FLOOR &&
      power > usual * BEAT_RATIO &&
      power > before &&
      now - beatAt >= BEAT_GAP_MS;
    if (beat) beatAt = now;
    heard.push({ at: now, power });
    sum += power;
    return beat;
  };
}
