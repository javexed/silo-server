import { NEUTRAL_COVER_COLORS, type Rgb } from "./colors";
import type { SiloVis } from "./siloVis";

// What the packs that ship take from the television's messages.

/** The newest samples as an analyser hands them out in bytes, 128 at rest, from the frame's floats. */
export function waveBytes(samples: Float32Array, into: Uint8Array): Uint8Array {
  const from = Math.max(0, samples.length - into.length);
  for (let at = 0; at < into.length; at++) {
    const value = Math.floor(128 * (1 + (samples[from + at] ?? 0)));
    into[at] = value < 0 ? 0 : value > 255 ? 255 : value;
  }
  return into;
}

/** The colours of the track that plays: two at least, the neutral ones until a track is told. */
export function trackColors(vis: SiloVis): () => readonly Rgb[] {
  let colors: readonly Rgb[] = NEUTRAL_COVER_COLORS;
  vis.on("track", (track) => {
    if (track.colors.length >= 2) colors = track.colors;
    else if (track.colors.length === 1) colors = [track.colors[0]!, NEUTRAL_COVER_COLORS[0]!];
    else colors = NEUTRAL_COVER_COLORS;
  });
  return () => colors;
}

/**
 * A rate that was tuned for frames `ms` apart, for a step of `dt` seconds:
 * the share of the way that frames of that length would have gone.
 */
export function perStep(share: number, dt: number, ms: number): number {
  return 1 - Math.pow(1 - share, (dt * 1000) / ms);
}
