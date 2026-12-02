import type { components } from "@/api/v2/schema";
import { buildItemHref } from "@/lib/mediaNavigation";

/** A music album as listMusicAlbums answers it. */
export type MusicAlbum = components["schemas"]["MusicAlbum"];

/** The groups an artist's discography is split into, in the order they are offered. */
export const DISCOGRAPHY_GROUPS = [
  "albums",
  "live",
  "compilations",
  "singles",
  "appearsOn",
] as const;
export type DiscographyGroup = (typeof DISCOGRAPHY_GROUPS)[number];

const GROUP_OF_RELEASE_TYPE: Record<MusicAlbum["release_type"], DiscographyGroup> = {
  album: "albums",
  live: "live",
  compilation: "compilations",
  single: "singles",
};

/** The group an album of an artist's discography is listed under. */
export function discographyGroupOf(album: MusicAlbum): DiscographyGroup {
  return album.appears_on ? "appearsOn" : GROUP_OF_RELEASE_TYPE[album.release_type];
}

/** An artist's albums by discography group, each in the order they were listed. */
export function groupDiscography(
  albums: readonly MusicAlbum[],
): Record<DiscographyGroup, MusicAlbum[]> {
  const groups: Record<DiscographyGroup, MusicAlbum[]> = {
    albums: [],
    live: [],
    compilations: [],
    singles: [],
    appearsOn: [],
  };
  for (const album of albums) groups[discographyGroupOf(album)].push(album);
  return groups;
}

/** The page of an album. */
export function buildMusicAlbumHref(albumId: string, libraryId?: number): string {
  return buildItemHref({ contentId: albumId, libraryId });
}

/** The Listen now page of a music library. */
export function buildMusicHomeHref(libraryId: number): string {
  return `/library/${libraryId}`;
}

/** The Albums browse of a music library. */
export function buildMusicAlbumsHref(libraryId: number): string {
  return `/library/${libraryId}?tab=library`;
}

/** The Artists browse of a music library. */
export function buildMusicArtistsHref(libraryId: number): string {
  return `/library/${libraryId}?tab=library&type=artists`;
}
