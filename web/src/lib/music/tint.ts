import type { CSSProperties } from "react";

import { getAverageColor } from "@/lib/thumbhash";

/**
 * The style that tints a music surface (music.css) from a cover: the average
 * colour of its thumbhash as --music-tint. Undefined without a cover, which
 * leaves the surface on the theme's own colour.
 */
export function musicTintStyle(thumbhash: string | undefined | null): CSSProperties | undefined {
  const tint = thumbhash ? getAverageColor(thumbhash) : null;
  return tint ? ({ "--music-tint": tint } as CSSProperties) : undefined;
}
