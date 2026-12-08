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

/** Each channel's own spectrum, unsmoothed and four times as fine: what a pack may ask for. */
export interface StereoTap {
  left: AnalyserNode;
  right: AnalyserNode;
}

interface Tap extends VisualizerTap {
  stereo: StereoTap | null;
  stream: MediaStream;
  /** The track the analysers hear. */
  track: MediaStreamTrack | null;
  source: MediaStreamAudioSourceNode | null;
  connect: (event?: Event) => void;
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
      stereo: null,
      stream,
      track: null,
      source: null,
      connect: (event) => {
        // The stream gets its audio track when the element has something to
        // play, and a new one with each track of the queue. A track skipped
        // to is added beside the one before, which stays live but silent; a
        // source of the whole stream takes whichever track's id sorts first,
        // so it is made of the newest track alone.
        const live = stream.getAudioTracks().filter((one) => one.readyState === "live");
        const added = (event as MediaStreamTrackEvent | undefined)?.track ?? null;
        const track = live.find((one) => one === added) ?? live.at(-1) ?? null;
        if (track === tap.track) return;
        tap.source?.disconnect();
        tap.source = null;
        tap.track = track;
        if (track) {
          tap.source = context.createMediaStreamSource(new MediaStream([track]));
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

/** The points of each channel's analyser. */
export const STEREO_FFT = 4096;

/**
 * The two analysers that hear the channels apart, made when a pack first
 * asks for them and kept with the tap. A track with one channel sounds in
 * both.
 */
export function stereoTapOf(tap: VisualizerTap): StereoTap {
  const whole = tap as Tap;
  if (whole.stereo) return whole.stereo;
  const { context, bus } = tap;
  const both = context.createGain();
  both.channelCount = 2;
  both.channelCountMode = "explicit";
  both.channelInterpretation = "speakers";
  bus.connect(both);
  const split = context.createChannelSplitter(2);
  both.connect(split);
  const analyser = (channel: number) => {
    const node = context.createAnalyser();
    node.fftSize = STEREO_FFT;
    node.smoothingTimeConstant = 0;
    split.connect(node, channel);
    return node;
  };
  whole.stereo = { left: analyser(0), right: analyser(1) };
  return whole.stereo;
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

/** The analyser's level below which a part of the sound counts as silent, by where the part starts. */
const BAND_FLOOR = 0.3;

/**
 * How loud the sound is between two frequencies, 0 to 1, from an analyser's
 * bytes: their mean, spread out again as the low end's is (bassLevel).
 */
export function bandLevel(
  levels: Uint8Array,
  sampleRate: number,
  fromHz: number,
  toHz: number,
): number {
  const binHz = sampleRate / (levels.length * 2);
  const from = Math.min(levels.length - 1, Math.max(1, Math.floor(fromHz / binHz)));
  const to = Math.min(levels.length, Math.max(from + 1, Math.ceil(toHz / binHz)));
  let sum = 0;
  for (let bin = from; bin < to; bin++) sum += levels[bin]!;
  const level = sum / (to - from) / 255;
  return Math.pow(Math.max(0, level - BAND_FLOOR) / (1 - BAND_FLOOR), 1.6);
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
