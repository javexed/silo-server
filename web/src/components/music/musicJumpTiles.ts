import { useMemo } from "react";

import { useMusicHref } from "@/components/music/musicHref";
import { useMusicAlbumShelf } from "@/hooks/queries/musicAlbums";
import { buildPlaylistHref, useLikedTracks, useOwnPlaylists } from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";
import { buildMusicAlbumHref } from "@/lib/music/albums";

/** How many tiles Jump back in holds. */
const JUMP_TILES = 8;

export interface JumpTile {
  key: string;
  to: string;
  title: string;
  subtitle: string;
  /** When it was last played, or a playlist last changed; orders the tiles. */
  at: number;
  cover: { url?: string; thumbhash?: string; icon?: "playlist" | "liked" };
}

/**
 * The tiles to go back to: the albums the profile played last and its
 * playlists, the latest first, then Liked songs when there are any.
 */
export function useMusicJumpTiles(libraryId: number, limit = JUMP_TILES): JumpTile[] {
  const t = useT();
  const resolve = useMusicHref();
  const played = useMusicAlbumShelf("played", libraryId);
  const playlists = useOwnPlaylists();
  const likedCount = useLikedTracks().data?.length ?? 0;
  return useMemo(() => {
    const tiles: JumpTile[] = (played.data ?? []).map((album) => ({
      key: album.album_id,
      to: resolve(buildMusicAlbumHref(album.album_id, libraryId)),
      title: album.title,
      subtitle: album.artist ?? t("web.music.itemType.album"),
      at: album.last_played_at ? Date.parse(album.last_played_at) : 0,
      cover: { url: album.poster_url, thumbhash: album.poster_thumbhash },
    }));
    for (const playlist of playlists.data ?? []) {
      tiles.push({
        key: playlist.id,
        to: resolve(buildPlaylistHref(playlist.id)),
        title: playlist.name,
        subtitle: t("web.music.home.playlistTracks", { count: playlist.item_count ?? 0 }),
        at: Date.parse(playlist.updated_at) || 0,
        cover: { url: playlist.poster_url, thumbhash: playlist.poster_thumbhash, icon: "playlist" },
      });
    }
    tiles.sort((a, b) => b.at - a.at);
    const shown = tiles.slice(0, likedCount > 0 ? limit - 1 : limit);
    if (likedCount > 0) {
      shown.push({
        key: "liked",
        to: resolve("/music/liked"),
        title: t("web.music.liked.title"),
        subtitle: t("web.music.home.playlistTracks", { count: likedCount }),
        at: 0,
        cover: { icon: "liked" },
      });
    }
    return shown;
  }, [libraryId, likedCount, limit, played.data, playlists.data, resolve, t]);
}
