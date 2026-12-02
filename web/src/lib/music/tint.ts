import type { CSSProperties } from "react";

import { musicPlaceholder } from "@/lib/music/placeholder";
import { getAverageColor } from "@/lib/thumbhash";

/**
 * The style that tints a music surface (music.css) from a cover: the average
 * colour of its thumbhash as --music-tint. Undefined with neither a cover nor a
 * title, which leaves the surface on the theme's own colour.
 */
export function musicTintStyle(
  thumbhash: string | undefined | null,
  /** The album's title: without a cover, the tint is its placeholder cover's colour. */
  title?: string,
): CSSProperties | undefined {
  const tint =
    (thumbhash ? getAverageColor(thumbhash) : null) ??
    (title ? musicPlaceholder(title).background : null);
  return tint ? ({ "--music-tint": tint } as CSSProperties) : undefined;
}
