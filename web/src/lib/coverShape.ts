/**
 * Whether an item's cover art is square (a book or album cover) rather than
 * an upright 2:3 poster. Cards, rows and grids that hold these types size
 * their artwork from this.
 */
export function hasSquareCover(type: string | undefined): boolean {
  return type === "audiobook" || type === "music_album";
}

/** Whether a catalog or search media scope lists only square covers. */
export function scopeHasSquareCovers(mediaScope: string | undefined): boolean {
  return mediaScope === "audiobook" || mediaScope === "music";
}
