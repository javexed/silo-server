import type { MessageKey } from "@/i18n";
import type { MusicLibraryTab } from "@/lib/music/app";

export type LibrarySort = "played" | "added" | "title" | "year";
export type LibraryView = "grid" | "list";
export type AlbumType = "album" | "compilation" | "live";

export const TAB_LABELS: Record<MusicLibraryTab, MessageKey> = {
  playlists: "web.music.app.library.playlists",
  albums: "web.music.browse.albumsTab",
  artists: "web.music.browse.artistsTab",
  songs: "web.music.app.library.songs",
  liked: "web.music.liked.title",
  singles: "web.music.artist.singles",
};

/** The grid of covers the tabs that are not songs share. */
export const GRID_CLASS =
  "grid list-none grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-x-4 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] sm:gap-x-5";

/** Whether one of `texts` has what is typed in the filter box, whatever the case. */
export function matches(filter: string, ...texts: (string | undefined)[]): boolean {
  const needle = filter.trim().toLocaleLowerCase();
  return needle === "" || texts.some((text) => text?.toLocaleLowerCase().includes(needle));
}
