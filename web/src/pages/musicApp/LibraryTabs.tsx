import { useEffect, useMemo, type ReactNode } from "react";
import { Heart, ListMusic } from "lucide-react";

import ArtistCovers from "@/components/music/ArtistCovers";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import { useMusicHref } from "@/components/music/musicHref";
import MusicTrackList from "@/components/music/MusicTrackList";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Skeleton } from "@/components/ui/skeleton";
import { useMusicArtists, type MusicArtistSort } from "@/hooks/queries/music";
import { useMusicLibraryAlbums, type MusicLibraryAlbumSort } from "@/hooks/queries/musicAlbums";
import {
  buildPlaylistHref,
  useLikedTracks,
  useMusicLibraryTracks,
  useOwnPlaylists,
} from "@/hooks/queries/musicTracks";
import { numberText, useT } from "@/i18n";
import { buildMusicAlbumHref, type MusicAlbum } from "@/lib/music/albums";
import {
  buildMusicArtistHref,
  musicTrackFromV2,
  playableTracks,
  type MusicTrack,
} from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import type { MusicQueueSource } from "@/pages/music/player/musicQueue";
import {
  GRID_CLASS,
  matches,
  TAB_LABELS,
  type AlbumType,
  type LibrarySort,
  type LibraryView,
} from "./libraryModel";
import { Empty, GridSkeleton, NextPage, RowLink } from "./LibraryParts";

// The tabs of the app's library, each a listing of its own.

const ALBUM_SORTS: Record<LibrarySort, MusicLibraryAlbumSort> = {
  played: "-played",
  added: "-added",
  title: "title",
  year: "year",
};

export function AlbumsTab({
  libraryId,
  sort,
  type,
  filter,
  view,
}: {
  libraryId: number;
  sort: LibrarySort;
  type: AlbumType | undefined;
  filter: string;
  view: LibraryView;
}) {
  const t = useT();
  const resolve = useMusicHref();
  const listing = useMusicLibraryAlbums(libraryId, {
    sort: ALBUM_SORTS[sort],
    releaseType: type,
    search: filter,
  });
  const albums = useMemo(
    () => listing.data?.pages.flatMap((page) => page.items) ?? [],
    [listing.data?.pages],
  );
  const line = (album: MusicAlbum) =>
    [album.artist, album.year ? numberText(album.year) : ""].filter(Boolean).join(" · ");

  if (listing.isLoading) return <GridSkeleton />;
  if (listing.isError && albums.length === 0) {
    return (
      <PageUnavailable
        title={t("web.music.home.loadFailed")}
        description={loadErrorDescription(listing.error)}
        onRetry={() => void listing.refetch()}
        retrying={listing.isFetching}
      />
    );
  }
  if (albums.length === 0) {
    return (
      <Empty>
        {filter
          ? t("web.music.app.library.noMatch", { filter })
          : sort === "played"
            ? t("web.music.home.nothingPlayed")
            : t("web.music.app.library.noAlbums")}
      </Empty>
    );
  }
  return (
    <>
      {view === "grid" ? (
        <ul className={GRID_CLASS}>
          {albums.map((album) => (
            <li key={album.album_id} className="min-w-0">
              <MusicAlbumCard album={album} libraryId={libraryId} subtitle={line(album)} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid list-none gap-0.5">
          {albums.map((album) => (
            <li key={album.album_id}>
              <RowLink
                to={resolve(buildMusicAlbumHref(album.album_id, libraryId))}
                title={album.title}
                subtitle={line(album)}
                cover={
                  <span className="block w-full">
                    <MediaCardArtwork
                      src={album.poster_url}
                      alt=""
                      mediaType="music_album"
                      thumbhash={album.poster_thumbhash}
                      placeholderTitle={album.title}
                      square
                      scrim="none"
                    />
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      )}
      <NextPage listing={listing} />
    </>
  );
}

export function ArtistsTab({
  libraryId,
  sort,
  filter,
  view,
  onTotal,
}: {
  libraryId: number;
  sort: LibrarySort;
  filter: string;
  view: LibraryView;
  onTotal: (total: number | null) => void;
}) {
  const t = useT();
  const resolve = useMusicHref();
  const artistSort: MusicArtistSort = sort === "played" ? "plays" : "name";
  const listing = useMusicArtists(libraryId, artistSort, filter);
  const artists = useMemo(
    () => listing.data?.pages.flatMap((page) => page.items) ?? [],
    [listing.data?.pages],
  );
  const first = listing.data?.pages[0];
  // The count on the tab is the whole library's, not a filter's.
  const total = first?.total_exact && filter === "" && sort !== "played" ? first.total : null;
  useEffect(() => {
    if (total !== null) onTotal(total);
  }, [onTotal, total]);
  const line = (albumCount: number) =>
    albumCount > 0
      ? t("web.music.artists.albumCount", { count: albumCount })
      : t("web.music.artist.singles");

  if (listing.isLoading) return <GridSkeleton round />;
  if (listing.isError && artists.length === 0) {
    return (
      <PageUnavailable
        title={t("web.music.artists.loadFailed")}
        description={loadErrorDescription(listing.error)}
        onRetry={() => void listing.refetch()}
        retrying={listing.isFetching}
      />
    );
  }
  if (artists.length === 0) {
    return (
      <Empty>
        {filter
          ? t("web.music.artists.noMatch", { filter })
          : sort === "played"
            ? t("web.music.home.nothingPlayed")
            : t("web.music.artists.empty")}
      </Empty>
    );
  }
  return (
    <>
      {view === "grid" ? (
        <ul className={GRID_CLASS}>
          {artists.map((artist) => (
            <li key={artist.person_id} className="min-w-0">
              <ViewTransitionLink
                to={resolve(buildMusicArtistHref(artist.person_id, libraryId))}
                className="group/artist grid content-start gap-0.5 rounded-xl text-center"
              >
                <span className="transition-transform duration-(--duration-fast) group-hover/artist:scale-[1.03]">
                  <ArtistCovers name={artist.name} urls={artist.poster_urls} />
                </span>
                <span dir="auto" className="mt-2 truncate text-sm font-semibold tracking-tight">
                  {artist.name}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                  {line(artist.album_count)}
                </span>
              </ViewTransitionLink>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid list-none gap-0.5">
          {artists.map((artist) => (
            <li key={artist.person_id}>
              <RowLink
                to={resolve(buildMusicArtistHref(artist.person_id, libraryId))}
                title={artist.name}
                subtitle={line(artist.album_count)}
                cover={
                  <ArtistCovers
                    name={artist.name}
                    urls={artist.poster_urls}
                    className="rounded-none"
                  />
                }
              />
            </li>
          ))}
        </ul>
      )}
      <NextPage listing={listing} />
    </>
  );
}

/** A list of tracks that plays from the row chosen, through the rest of the list. */
function Tracks({
  tracks,
  label,
  source,
}: {
  tracks: readonly MusicTrack[];
  label: string;
  source?: MusicQueueSource;
}) {
  const music = useMusicPlaybackController();
  const queue = playableTracks(tracks);
  const loaded = music?.currentTrack?.contentId;
  return (
    <MusicTrackList
      tracks={tracks}
      label={label}
      currentTrackId={loaded}
      playing={Boolean(music?.playing)}
      onPlay={(track) => {
        const index = queue.findIndex((entry) => entry.contentId === track.contentId);
        if (index >= 0) music?.playTracks(queue, index, { source });
      }}
    />
  );
}

export function SongsTab({
  libraryId,
  tab,
  filter,
}: {
  libraryId: number;
  tab: "songs" | "singles";
  filter: string;
}) {
  const t = useT();
  const listing = useMusicLibraryTracks(libraryId, tab, filter);
  const tracks = useMemo(
    () => listing.data?.pages.flatMap((page) => page.items.map(musicTrackFromV2)) ?? [],
    [listing.data?.pages],
  );
  if (listing.isLoading) {
    return (
      <div aria-busy="true" className="grid gap-2">
        <span className="sr-only">{t("web.music.album.loadingTracks")}</span>
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-13 rounded-lg" />
        ))}
      </div>
    );
  }
  if (listing.isError && tracks.length === 0) {
    return (
      <PageUnavailable
        title={t("web.music.home.loadFailed")}
        description={loadErrorDescription(listing.error)}
        onRetry={() => void listing.refetch()}
        retrying={listing.isFetching}
      />
    );
  }
  if (tracks.length === 0) {
    return (
      <Empty>
        {filter
          ? t("web.music.app.library.noMatch", { filter })
          : t("web.music.app.library.noSongs")}
      </Empty>
    );
  }
  return (
    <>
      <Tracks tracks={tracks} label={t(TAB_LABELS[tab])} />
      <NextPage listing={listing} />
    </>
  );
}

export function LikedTab({ sort, filter }: { sort: LibrarySort; filter: string }) {
  const t = useT();
  const liked = useLikedTracks();
  const title = t("web.music.liked.title");
  const tracks = useMemo(() => {
    const shown = (liked.data ?? []).filter((track) =>
      matches(filter, track.title, track.artist, track.albumTitle),
    );
    return sort === "title" ? shown.sort((a, b) => a.title.localeCompare(b.title)) : shown;
  }, [filter, liked.data, sort]);
  if (liked.isLoading) return <Skeleton className="h-13 rounded-lg" />;
  if (tracks.length === 0) {
    return (
      <Empty>
        {filter ? t("web.music.app.library.noMatch", { filter }) : t("web.music.liked.empty")}
      </Empty>
    );
  }
  return (
    <Tracks tracks={tracks} label={title} source={{ kind: "liked", title, href: "/music/liked" }} />
  );
}

export function PlaylistsTab({
  sort,
  filter,
  view,
}: {
  sort: LibrarySort;
  filter: string;
  view: LibraryView;
}) {
  const t = useT();
  const resolve = useMusicHref();
  const playlists = useOwnPlaylists();
  const likedCount = useLikedTracks().data?.length ?? 0;
  const shown = useMemo(() => {
    const list = (playlists.data ?? []).filter((playlist) => matches(filter, playlist.name));
    return sort === "title"
      ? list.sort((a, b) => a.name.localeCompare(b.name))
      : list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [filter, playlists.data, sort]);
  const likedTitle = t("web.music.liked.title");
  const showLiked = likedCount > 0 && matches(filter, likedTitle);
  const tracksLine = (count: number) => t("web.music.home.playlistTracks", { count });

  if (playlists.isLoading) return <GridSkeleton />;
  if (shown.length === 0 && !showLiked) {
    return (
      <Empty>
        {filter
          ? t("web.music.app.library.noMatch", { filter })
          : t("web.music.app.library.noPlaylists")}
      </Empty>
    );
  }
  const likedCover = <Heart aria-hidden="true" className="size-1/3 fill-current text-red-400" />;
  const playlistCover = (playlist: (typeof shown)[number]) =>
    playlist.poster_url ? (
      <span className="block w-full">
        <MediaCardArtwork
          src={playlist.poster_url}
          alt=""
          mediaType="music_album"
          thumbhash={playlist.poster_thumbhash}
          placeholderTitle={playlist.name}
          square
          scrim="none"
        />
      </span>
    ) : (
      <ListMusic aria-hidden="true" className="size-1/3" />
    );
  if (view === "list") {
    return (
      <ul className="grid list-none gap-0.5">
        {showLiked && (
          <li>
            <RowLink
              to={resolve("/music/liked")}
              title={likedTitle}
              subtitle={tracksLine(likedCount)}
              cover={likedCover}
            />
          </li>
        )}
        {shown.map((playlist) => (
          <li key={playlist.id}>
            <RowLink
              to={resolve(buildPlaylistHref(playlist.id))}
              title={playlist.name}
              subtitle={tracksLine(playlist.item_count ?? 0)}
              cover={playlistCover(playlist)}
            />
          </li>
        ))}
      </ul>
    );
  }
  const card = (key: string, to: string, title: string, subtitle: string, cover: ReactNode) => (
    <li key={key} className="min-w-0">
      <ViewTransitionLink to={to} className="grid min-w-0 content-start gap-0.5 rounded-lg">
        <span className="bg-surface text-muted-foreground flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg">
          {cover}
        </span>
        <span dir="auto" className="mt-2 truncate text-sm font-semibold tracking-tight">
          {title}
        </span>
        <span className="text-muted-foreground truncate text-xs">{subtitle}</span>
      </ViewTransitionLink>
    </li>
  );
  return (
    <ul className={GRID_CLASS}>
      {showLiked &&
        card("liked", resolve("/music/liked"), likedTitle, tracksLine(likedCount), likedCover)}
      {shown.map((playlist) =>
        card(
          playlist.id,
          resolve(buildPlaylistHref(playlist.id)),
          playlist.name,
          tracksLine(playlist.item_count ?? 0),
          playlistCover(playlist),
        ),
      )}
    </ul>
  );
}
