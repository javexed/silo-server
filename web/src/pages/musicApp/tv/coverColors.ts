import { useEffect, useState } from "react";
import { thumbHashToRGBA } from "thumbhash";

// A cover's colours, for the visualizer styles that are drawn in them. The
// cover is sampled on a small canvas, which a browser allows for a picture
// from this origin, as the server's covers are, and for one from elsewhere
// only when that origin says so. When it does not, the colours come from the
// cover's thumbhash, which is a small blurred copy of it, and else they are
// the neutral ones.

export type Rgb = readonly [number, number, number];

export const NEUTRAL_COVER_COLORS: readonly Rgb[] = [
  [255, 255, 255],
  [198, 208, 224],
];

/** The cover is sampled at this many pixels a side. */
const SAMPLE = 24;
const MAX_COLORS = 4;
/** Colours closer than this are one colour. */
const MIN_DISTANCE = 72;
/** On a dark screen a colour's strongest channel is raised to this. */
const LIFT_TO = 215;

/**
 * The colours that stand out in a picture, most telling first: up to four,
 * apart from each other, and light enough to draw with on black. `rgba` is
 * the pixels as a canvas gives them. Empty for a picture without pixels.
 */
export function pickCoverColors(rgba: ArrayLike<number>): Rgb[] {
  // Pixels are gathered by their colour, eight steps a channel.
  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();
  let total = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue;
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
    total += 1;
  }
  if (total === 0) return [];

  // A colour tells more the more of the cover it fills and the stronger it
  // is; what is nearly black tells nothing on a black screen.
  const ranked = Array.from(buckets.values(), ({ r, g, b, count }) => {
    const color: Rgb = [r / count, g / count, b / count];
    const top = Math.max(...color);
    const saturation = top > 0 ? (top - Math.min(...color)) / top : 0;
    const weight = (count / total) * (0.12 + saturation) * (top < 40 ? 0.05 : 1);
    return { color, weight, share: count / total };
  }).sort((a, b) => b.weight - a.weight);

  const picked: Rgb[] = [];
  for (const { color, share } of ranked) {
    if (picked.length >= MAX_COLORS) break;
    // A few stray pixels are no colour of the cover.
    if (picked.length > 0 && share < 0.02) continue;
    const top = Math.max(...color);
    // Black is the screen: it is a colour only of a cover that has no other.
    if (picked.length > 0 && top < 40) continue;
    const lift = top > 0 && top < LIFT_TO ? LIFT_TO / top : 1;
    const lifted: Rgb = [
      Math.round(color[0] * lift),
      Math.round(color[1] * lift),
      Math.round(color[2] * lift),
    ];
    const apart = picked.every(
      (other) =>
        Math.hypot(other[0] - lifted[0], other[1] - lifted[1], other[2] - lifted[2]) >=
        MIN_DISTANCE,
    );
    if (apart) picked.push(lifted);
  }
  return picked;
}

export function rgbCss(color: Rgb, alpha = 1): string {
  return `rgb(${color[0]} ${color[1]} ${color[2]} / ${alpha})`;
}

function fromThumbhash(thumbhash: string | undefined): Rgb[] {
  if (!thumbhash) return [];
  try {
    const bytes = Uint8Array.from(atob(thumbhash), (char) => char.charCodeAt(0));
    return pickCoverColors(thumbHashToRGBA(bytes).rgba);
  } catch {
    return [];
  }
}

function isSameOrigin(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/** Reads the colours of the picture at `url`; rejects when the picture or its pixels cannot be had. */
function sampleCover(url: string): Promise<Rgb[]> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // A picture from elsewhere gives up its pixels only when asked for this way.
    if (!isSameOrigin(url)) image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onerror = () => reject(new Error("cover not loaded"));
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const draw = canvas.getContext("2d", { willReadFrequently: true });
        if (!draw) throw new Error("no canvas");
        draw.drawImage(image, 0, 0, SAMPLE, SAMPLE);
        resolve(pickCoverColors(draw.getImageData(0, 0, SAMPLE, SAMPLE).data));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("cover not readable"));
      }
    };
    image.src = url;
  });
}

// The covers of a queue come round again; a television page lives for days.
const known = new Map<string, readonly Rgb[]>();
const KNOWN_LIMIT = 200;

/**
 * The colours of a cover, for drawing on black: two to four of them, or the
 * neutral ones while the cover is read, when there is none, and when it
 * cannot be read.
 */
export function useCoverColors(url: string | undefined, thumbhash?: string | null): readonly Rgb[] {
  const [read, setRead] = useState<{ url: string; colors: readonly Rgb[] } | null>(null);
  useEffect(() => {
    if (!url || known.has(url)) return;
    let stale = false;
    const keep = (colors: Rgb[]) => {
      // One colour alone gets white beside it: every style draws with two at least.
      const usable =
        colors.length === 0
          ? NEUTRAL_COVER_COLORS
          : colors.length === 1
            ? [colors[0]!, NEUTRAL_COVER_COLORS[0]!]
            : colors;
      if (known.size >= KNOWN_LIMIT) known.clear();
      known.set(url, usable);
      if (!stale) setRead({ url, colors: usable });
    };
    sampleCover(url).then(keep, () => keep(fromThumbhash(thumbhash ?? undefined)));
    return () => {
      stale = true;
    };
  }, [thumbhash, url]);
  if (!url) return NEUTRAL_COVER_COLORS;
  return known.get(url) ?? (read?.url === url ? read.colors : NEUTRAL_COVER_COLORS);
}
