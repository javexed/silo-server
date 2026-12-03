import { useMemo } from "react";
import { Heart, ListMusic } from "lucide-react";

import { loadErrorDescription } from "@/components/loadErrorDescription";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import ArtistCovers from "@/components/music/ArtistCovers";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import MusicShelf, { SHELF_CARD_CLASS } from "@/components/music/MusicShelf";
import PageUnavailable from "@/components/PageUnavailable";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useMusicAlbumShelf,
  useMusicTopArtists,
  useRefreshMusicPlays,
} from "@/hooks/queries/musicAlbums";
import { buildPlaylistHref, useLikedTracks, useOwnPlaylists } from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";
import {
  buildMusicAlbumHref,
  buildMusicAlbumsHref,
  buildMusicArtistsHref,
  type MusicAlbum,
} from "@/lib/music/albums";
import { buildMusicArtistHref } from "@/lib/music/tracks";
import { cn } from "@/lib/utils";

/** How many tiles Jump back in holds. */
const JUMP_TILES = 8;

interface JumpTile {
  key: string;
  to: string;
  title: string;
  subtitle: string;
  /** When it was last played, or a playlist last changed; orders the tiles. */
  at: number;
  cover: { url?: string; thumbhash?: string; icon?: "playlist" | "liked" };
}

function JumpTileLink({ tile }: { tile: JumpTile }) {
  return (
    <ViewTransitionLink
      to={tile.to}
      className="bg-surface hover:bg-surface-raised flex min-h-16 min-w-0 items-center gap-3 overflow-hidden rounded-lg transition-colors"
    >
      <span className="bg-muted text-muted-foreground flex size-16 shrink-0 items-center justify-center overflow-hidden">
        {tile.cover.icon === "liked" ? (
          <Heart aria-hidden="true" className="size-6 fill-current text-red-400" />
        ) : tile.cover.icon === "playlist" && !tile.cover.url ? (
          <ListMusic aria-hidden="true" className="size-6" />
        ) : (
          <span className="block w-full">
            <MediaCardArtwork
              src={tile.cover.url}
              alt=""
              mediaType="music_album"
              thumbhash={tile.cover.thumbhash}
              placeholderTitle={tile.title}
              square
              scrim="none"
            />
          </span>
        )}
      </span>
      <span className="grid min-w-0 gap-0.5 pe-3">
        <span dir="auto" className="truncate text-sm font-semibold">
          {tile.title}
        </span>
        <span dir="auto" className="text-muted-foreground truncate text-xs">
          {tile.subtitle}
        </span>
      </span>
    </ViewTransitionLink>
  );
}

function AlbumShelf({
  title,
  albums,
  libraryId,
  action,
}: {
  title: string;
  albums: readonly MusicAlbum[] | undefined;
  libraryId: number;
  action?: { label: string; to: string };
}) {
  if (!albums || albums.length === 0) return null;
  return (
    <MusicShelf title={title} action={action}>
      {albums.map((album) => (
        <li key={album.album_id} className={SHELF_CARD_CLASS}>
          <MusicAlbumCard album={album} libraryId={libraryId} />
        </li>
      ))}
    </MusicShelf>
  );
}

/**
 * Listen now: what a music library opens on. Rows made of the profile's own
 * listening (albums and playlists to go back to, albums played lately, ones
 * not played for a while, the artists it plays most) around what is new.
 */
export default function MusicHome({ libraryId }: { libraryId: number }) {
  const t = useT();
  useRefreshMusicPlays();
  const played = useMusicAlbumShelf("played", libraryId);
  const added = useMusicAlbumShelf("added", libraryId);
  const rediscover = useMusicAlbumShelf("rediscover", libraryId);
  const artists = useMusicTopArtists(libraryId);
  const playlists = useOwnPlaylists();
  const likedCount = useLikedTracks().data?.length ?? 0;

  const jump = useMemo(() => {
    const tiles: JumpTile[] = (played.data ?? []).map((album) => ({
      key: album.album_id,
      to: buildMusicAlbumHref(album.album_id, libraryId),
      title: album.title,
      subtitle: album.artist ?? t("web.music.itemType.album"),
      at: album.last_played_at ? Date.parse(album.last_played_at) : 0,
      cover: { url: album.poster_url, thumbhash: album.poster_thumbhash },
    }));
    for (const playlist of playlists.data ?? []) {
      tiles.push({
        key: playlist.id,
        to: buildPlaylistHref(playlist.id),
        title: playlist.name,
        subtitle: t("web.music.home.playlistTracks", { count: playlist.item_count ?? 0 }),
        at: Date.parse(playlist.updated_at) || 0,
        cover: { url: playlist.poster_url, thumbhash: playlist.poster_thumbhash, icon: "playlist" },
      });
    }
    tiles.sort((a, b) => b.at - a.at);
    const shown = tiles.slice(0, likedCount > 0 ? JUMP_TILES - 1 : JUMP_TILES);
    if (likedCount > 0) {
      shown.push({
        key: "liked",
        to: "/music/liked",
        title: t("web.music.liked.title"),
        subtitle: t("web.music.home.playlistTracks", { count: likedCount }),
        at: 0,
        cover: { icon: "liked" },
      });
    }
    return shown;
  }, [libraryId, likedCount, played.data, playlists.data, t]);

  const loading = played.isLoading || added.isLoading;
  if (added.isError && !added.data) {
    return (
      <PageUnavailable
        title={t("web.music.home.loadFailed")}
        description={loadErrorDescription(added.error)}
        onRetry={() => void added.refetch()}
        retrying={added.isFetching}
      />
    );
  }

  const nothingPlayed = !loading && (played.data?.length ?? 0) === 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-9 px-4 py-6 sm:px-6 lg:px-10 xl:px-12">
      <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
        {t("web.music.home.title")}
      </h1>

      {loading ? (
        <div aria-busy="true" className="grid gap-9">
          <span className="sr-only">{t("web.music.home.loading")}</span>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
          <div className="flex gap-5 overflow-hidden">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className={cn(SHELF_CARD_CLASS, "aspect-square rounded-lg")} />
            ))}
          </div>
        </div>
      ) : (
        <>
          {jump.length > 0 && (
            <section aria-labelledby="music-home-jump" className="grid gap-3">
              <h2 id="music-home-jump" className="font-display text-xl font-bold tracking-tight">
                {t("web.music.home.jumpBackIn")}
              </h2>
              <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2.5">
                {jump.map((tile) => (
                  <li key={tile.key} className="min-w-0">
                    <JumpTileLink tile={tile} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {nothingPlayed && (
            <p className="text-muted-foreground text-sm">{t("web.music.home.nothingPlayed")}</p>
          )}

          <AlbumShelf
            title={t("web.music.home.recentlyPlayed")}
            albums={played.data}
            libraryId={libraryId}
          />
          <AlbumShelf
            title={t("web.music.home.recentlyAdded")}
            albums={added.data}
            libraryId={libraryId}
            action={{ label: t("web.music.home.showAll"), to: buildMusicAlbumsHref(libraryId) }}
          />
          <AlbumShelf
            title={t("web.music.home.rediscover")}
            albums={rediscover.data}
            libraryId={libraryId}
          />

          {artists.data && artists.data.length > 0 && (
            <MusicShelf
              title={t("web.music.home.topArtists")}
              action={{ label: t("web.music.home.showAll"), to: buildMusicArtistsHref(libraryId) }}
            >
              {artists.data.map((artist) => (
                <li key={artist.person_id} className={SHELF_CARD_CLASS}>
                  <ViewTransitionLink
                    to={buildMusicArtistHref(artist.person_id, libraryId)}
                    className="group/artist grid content-start gap-0.5 rounded-xl text-center"
                  >
                    <span className="transition-transform duration-(--duration-fast) group-hover/artist:scale-[1.03]">
                      <ArtistCovers name={artist.name} urls={artist.poster_urls} />
                    </span>
                    <span dir="auto" className="mt-2 truncate text-sm font-semibold tracking-tight">
                      {artist.name}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {artist.album_count > 0
                        ? t("web.music.artists.albumCount", { count: artist.album_count })
                        : t("web.music.artist.singles")}
                    </span>
                  </ViewTransitionLink>
                </li>
              ))}
            </MusicShelf>
          )}
        </>
      )}
    </div>
  );
}
