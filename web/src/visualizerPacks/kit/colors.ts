// A cover's colours as the television hands them to a pack (`track.colors`),
// and the little the packs do with them. The app reads them from the cover
// (pages/musicApp/tv/coverColors.ts); the packs only draw in them.

export type Rgb = readonly [number, number, number];

/** What a track without a cover, or one that cannot be read, is drawn in. */
export const NEUTRAL_COVER_COLORS: readonly Rgb[] = [
  [255, 255, 255],
  [198, 208, 224],
];

export function rgbCss(color: Rgb, alpha = 1): string {
  return `rgb(${color[0]} ${color[1]} ${color[2]} / ${alpha})`;
}
