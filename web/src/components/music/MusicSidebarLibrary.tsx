import { Heart, ListMusic, type LucideIcon } from "lucide-react";
import { useLocation } from "react-router";

import type { UserLibrary } from "@/api/types";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import { useMusicHref } from "@/components/music/musicHref";
import OpenInMusicAppLink from "@/components/music/OpenInMusicAppLink";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { useFavorites } from "@/hooks/queries/favorites";
import { buildPlaylistHref, useLikedTracks, useOwnPlaylists } from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";
import { buildMusicAlbumHref } from "@/lib/music/albums";
import { isMusicLibraryType } from "@/pages/libraryPageSearchParams";

/** How many favorite albums the section lists. */
const PINNED_ALBUMS = 8;

/**
 * The music library a page belongs to: the library of a music library's own
 * page or of an album opened from it, else the first music library on the
 * music pages that belong to none (a playlist, Liked songs). Null anywhere
 * else.
 */
function useMusicContextLibrary(libraries: readonly UserLibrary[] | undefined): UserLibrary | null {
  const { pathname, search } = useLocation();
  const music = (libraries ?? []).filter((library) => isMusicLibraryType(library.type));
  if (music.length === 0) return null;
  const libraryPage = /^\/library\/(\d+)/.exec(pathname)?.[1];
  const libraryId =
    libraryPage ??
    (pathname.startsWith("/item/") || pathname.startsWith("/music/")
      ? new URLSearchParams(search).get("libraryId")
      : null);
  const named = music.find((library) => String(library.id) === libraryId);
  if (named) return named;
  return pathname.startsWith("/music/") ? music[0]! : null;
}

function Row({
  to,
  active,
  title,
  subtitle,
  cover,
  icon: Icon,
  iconClassName,
  onNavigate,
}: {
  to: string;
  active: boolean;
  title: string;
  subtitle: string;
  cover?: { url?: string; thumbhash?: string };
  icon?: LucideIcon;
  iconClassName?: string;
  onNavigate?: () => void;
}) {
  return (
    <li>
      <ViewTransitionLink
        to={to}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={`flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-1.5 transition-colors duration-150 ${
          active
            ? "text-sidebar-accent-foreground bg-sidebar-accent"
            : "text-sidebar-foreground hover:bg-sidebar-accent"
        }`}
      >
        <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md">
          {Icon && !cover?.url ? (
            <Icon aria-hidden="true" className={iconClassName ?? "size-4"} />
          ) : (
            <span className="block w-full">
              <MediaCardArtwork
                src={cover?.url}
                alt=""
                mediaType="music_album"
                thumbhash={cover?.thumbhash}
                placeholderTitle={title}
                square
                scrim="none"
              />
            </span>
          )}
        </span>
        <span className="grid min-w-0 gap-px">
          <span dir="auto" className="truncate text-[0.8125rem] font-semibold">
            {title}
          </span>
          <span dir="auto" className="text-muted-foreground truncate text-[0.6875rem]">
            {subtitle}
          </span>
        </span>
      </ViewTransitionLink>
    </li>
  );
}

/**
 * The sidebar's music section, shown on music pages: Liked songs, the
 * profile's playlists and its favorite albums.
 */
export default function MusicSidebarLibrary({
  libraries,
  show,
  onNavigate,
}: {
  libraries: readonly UserLibrary[] | undefined;
  /** False on the collapsed rail, which has no room for the rows. */
  show: boolean;
  onNavigate?: () => void;
}) {
  const library = useMusicContextLibrary(libraries);
  // The rows are read only where the section shows.
  if (!library || !show) return null;
  return (
    <>
      <MusicSidebarRows libraryId={library.id} onNavigate={onNavigate} />
      <OpenInMusicAppLink libraryId={library.id} onNavigate={onNavigate} className="px-3" />
    </>
  );
}

/** The rows themselves, under their heading: also the "Your music" of Silo Music's sidebar. */
export function MusicSidebarRows({
  libraryId,
  onNavigate,
}: {
  libraryId: number;
  onNavigate?: () => void;
}) {
  const t = useT();
  const resolve = useMusicHref();
  const { pathname } = useLocation();
  const pathOf = (href: string) => href.split("?")[0];
  const likedHref = resolve("/music/liked");
  const liked = useLikedTracks();
  const playlists = useOwnPlaylists();
  const favorites = useFavorites();

  const likedCount = liked.data?.length ?? 0;
  const albums = (favorites.data ?? [])
    .filter((item) => item.type === "music_album")
    .slice(0, PINNED_ALBUMS);
  return (
    <nav aria-labelledby="music-sidebar-library">
      <h2
        id="music-sidebar-library"
        className="text-muted-foreground mb-2 flex h-5 items-center px-3 text-[0.625rem] font-semibold tracking-[0.22em] uppercase"
      >
        {t("web.music.sidebar.heading")}
      </h2>
      <ul className="list-none space-y-0.5">
        <Row
          to={likedHref}
          active={pathname === likedHref}
          title={t("web.music.liked.title")}
          subtitle={t("web.music.home.playlistTracks", { count: likedCount })}
          icon={Heart}
          iconClassName="size-4 fill-current text-red-400"
          onNavigate={onNavigate}
        />
        {(playlists.data ?? []).map((playlist) => {
          const to = resolve(buildPlaylistHref(playlist.id));
          return (
            <Row
              key={playlist.id}
              to={to}
              active={pathname === to}
              title={playlist.name}
              subtitle={t("web.music.home.playlistTracks", { count: playlist.item_count ?? 0 })}
              cover={{ url: playlist.poster_url, thumbhash: playlist.poster_thumbhash }}
              icon={ListMusic}
              onNavigate={onNavigate}
            />
          );
        })}
        {albums.map((album) => {
          const to = resolve(buildMusicAlbumHref(album.content_id, libraryId));
          return (
            <Row
              key={album.content_id}
              to={to}
              active={pathname === pathOf(to)}
              title={album.title}
              subtitle={
                album.artists?.[0]
                  ? t("web.music.sidebar.albumBy", { artist: album.artists[0] })
                  : t("web.music.itemType.album")
              }
              cover={{ url: album.poster_url, thumbhash: album.poster_thumbhash }}
              onNavigate={onNavigate}
            />
          );
        })}
      </ul>
    </nav>
  );
}
