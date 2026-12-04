import { useCallback, useMemo } from "react";
import { ChevronLeft, Heart, ListMusic, Radio } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";

import ArtistCovers from "@/components/music/ArtistCovers";
import { useMusicArtists } from "@/hooks/queries/music";
import {
  useMusicAlbumShelf,
  useMusicGenres,
  useMusicLibraryAlbums,
  useMusicRadioArtists,
} from "@/hooks/queries/musicAlbums";
import { useLikedTracks, useOwnPlaylists } from "@/hooks/queries/musicTracks";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { useT, type MessageKey } from "@/i18n";
import { MUSIC_TV_PATH, musicTvHref } from "@/lib/music/app";
import type { MusicAlbum } from "@/lib/music/albums";
import { buildMusicArtistHref } from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import type { MusicRadioStart } from "@/pages/music/player/musicPlaybackContext";
import { useMusicAppLibraryId } from "../musicLibraryChoice";
import { TvArt, TvTile } from "./TvParts";

const TABS = ["home", "albums", "artists", "playlists", "radio"] as const;
type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, MessageKey> = {
  home: "web.music.app.nav.home",
  albums: "web.music.browse.albumsTab",
  artists: "web.music.browse.artistsTab",
  playlists: "web.music.app.library.playlists",
  radio: "web.music.app.nav.radio",
};

/** The server takes at most this many seed tracks. */
const LIKED_RADIO_SEEDS = 20;

function albumHref(album: MusicAlbum, libraryId: number): string {
  return `${musicTvHref(`albums/${encodeURIComponent(album.album_id)}`)}?libraryId=${libraryId}`;
}

function artistHref(personId: string, libraryId: number): string {
  return `${musicTvHref(`artists/${encodeURIComponent(personId)}`)}?libraryId=${libraryId}`;
}

/** Starting a radio goes to now playing, where it shows as it comes up. */
function useStartRadio() {
  const music = useMusicPlaybackController();
  const navigate = useNavigate();
  return useCallback(
    (radio: MusicRadioStart) => {
      music?.startRadio(radio);
      void navigate(MUSIC_TV_PATH);
    },
    [music, navigate],
  );
}

function AlbumTiles({
  albums,
  libraryId,
  firstIsDefault = false,
}: {
  albums: readonly MusicAlbum[];
  libraryId: number;
  firstIsDefault?: boolean;
}) {
  const navigate = useNavigate();
  return (
    <>
      {albums.map((album, index) => (
        <li key={album.album_id}>
          <TvTile
            title={album.title}
            subtitle={album.artist}
            art={<TvArt url={album.poster_url} title={album.title} />}
            onSelect={() => void navigate(albumHref(album, libraryId))}
            isDefault={firstIsDefault && index === 0}
          />
        </li>
      ))}
    </>
  );
}

/** Loads the next page when the end of a grid comes into view, as the focus walks down it. */
function NextPage({
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}) {
  const loadNext = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);
  const sentinelRef = useIntersectionObserver({
    onIntersect: loadNext,
    enabled: hasNextPage && !isFetchingNextPage,
  });
  return hasNextPage ? (
    <div ref={sentinelRef} aria-hidden="true" style={{ height: "4em" }} />
  ) : null;
}

function HomeTab({ libraryId }: { libraryId: number }) {
  const t = useT();
  const startRadio = useStartRadio();
  const played = useMusicAlbumShelf("played", libraryId);
  const added = useMusicAlbumShelf("added", libraryId);
  const radios = useMusicRadioArtists(libraryId);
  const hasPlayed = (played.data?.length ?? 0) > 0;
  return (
    <>
      {hasPlayed && (
        <section aria-labelledby="tv-home-played" className="tv-section">
          <h2 id="tv-home-played" className="tv-subheading">
            {t("web.music.home.jumpBackIn")}
          </h2>
          <ul className="tv-shelf" style={{ listStyle: "none" }}>
            <AlbumTiles albums={played.data ?? []} libraryId={libraryId} firstIsDefault />
          </ul>
        </section>
      )}
      {(radios.data?.length ?? 0) > 0 && (
        <section aria-labelledby="tv-home-radio" className="tv-section">
          <h2 id="tv-home-radio" className="tv-subheading">
            {t("web.music.app.home.radioForYou")}
          </h2>
          <ul className="tv-shelf" style={{ listStyle: "none" }}>
            {radios.data!.map((artist, index) => (
              <li key={artist.person_id}>
                <TvTile
                  round
                  title={t("web.music.app.radio.artistRadio", { name: artist.name })}
                  art={<ArtistCovers name={artist.name} urls={artist.poster_urls} />}
                  onSelect={() =>
                    startRadio({
                      seed: { kind: "artist", artistId: artist.person_id },
                      title: artist.name,
                      href: buildMusicArtistHref(artist.person_id, libraryId),
                      libraryId,
                    })
                  }
                  isDefault={!hasPlayed && index === 0}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {(added.data?.length ?? 0) > 0 && (
        <section aria-labelledby="tv-home-added" className="tv-section">
          <h2 id="tv-home-added" className="tv-subheading">
            {t("web.music.home.recentlyAdded")}
          </h2>
          <ul className="tv-shelf" style={{ listStyle: "none" }}>
            <AlbumTiles
              albums={added.data ?? []}
              libraryId={libraryId}
              firstIsDefault={!hasPlayed}
            />
          </ul>
        </section>
      )}
    </>
  );
}

function AlbumsTab({ libraryId }: { libraryId: number }) {
  const listing = useMusicLibraryAlbums(libraryId, { sort: "title", search: "" });
  const albums = useMemo(
    () => listing.data?.pages.flatMap((page) => page.items) ?? [],
    [listing.data?.pages],
  );
  return (
    <>
      <ul className="tv-grid" style={{ listStyle: "none" }}>
        <AlbumTiles albums={albums} libraryId={libraryId} firstIsDefault />
      </ul>
      <NextPage {...listing} />
    </>
  );
}

function ArtistsTab({ libraryId }: { libraryId: number }) {
  const navigate = useNavigate();
  const listing = useMusicArtists(libraryId, "name");
  const artists = useMemo(
    () => listing.data?.pages.flatMap((page) => page.items) ?? [],
    [listing.data?.pages],
  );
  return (
    <>
      <ul className="tv-grid" style={{ listStyle: "none" }}>
        {artists.map((artist, index) => (
          <li key={artist.person_id}>
            <TvTile
              round
              title={artist.name}
              art={<ArtistCovers name={artist.name} urls={artist.poster_urls} />}
              onSelect={() => void navigate(artistHref(artist.person_id, libraryId))}
              isDefault={index === 0}
            />
          </li>
        ))}
      </ul>
      <NextPage {...listing} />
    </>
  );
}

function PlaylistsTab() {
  const t = useT();
  const navigate = useNavigate();
  const playlists = useOwnPlaylists();
  const likedCount = useLikedTracks().data?.length ?? 0;
  const tracks = (count: number) => t("web.music.home.playlistTracks", { count });
  if (!playlists.isLoading && likedCount === 0 && (playlists.data?.length ?? 0) === 0) {
    return <p className="tv-muted">{t("web.music.app.library.noPlaylists")}</p>;
  }
  return (
    <ul className="tv-grid" style={{ listStyle: "none" }}>
      {likedCount > 0 && (
        <li>
          <TvTile
            title={t("web.music.liked.title")}
            subtitle={tracks(likedCount)}
            art={<Heart aria-hidden="true" fill="currentColor" className="text-red-400" />}
            onSelect={() => void navigate(musicTvHref("liked"))}
            isDefault
          />
        </li>
      )}
      {(playlists.data ?? []).map((playlist, index) => (
        <li key={playlist.id}>
          <TvTile
            title={playlist.name}
            subtitle={tracks(playlist.item_count ?? 0)}
            art={
              playlist.poster_url ? (
                <TvArt url={playlist.poster_url} title={playlist.name} />
              ) : (
                <ListMusic aria-hidden="true" />
              )
            }
            onSelect={() =>
              void navigate(musicTvHref(`playlists/${encodeURIComponent(playlist.id)}`))
            }
            isDefault={likedCount === 0 && index === 0}
          />
        </li>
      ))}
    </ul>
  );
}

function RadioTab({ libraryId }: { libraryId: number }) {
  const t = useT();
  const startRadio = useStartRadio();
  const artists = useMusicRadioArtists(libraryId);
  const genres = useMusicGenres(libraryId);
  const liked = useLikedTracks().data ?? [];
  const likedTitle = t("web.music.liked.title");
  const startLiked = () => {
    const picked = [...liked];
    for (let i = picked.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [picked[i], picked[j]] = [picked[j]!, picked[i]!];
    }
    startRadio({
      seed: {
        kind: "tracks",
        trackIds: picked.slice(0, LIKED_RADIO_SEEDS).map((track) => track.contentId),
      },
      title: likedTitle,
      href: "/music/liked",
    });
  };
  return (
    <>
      <section aria-labelledby="tv-radio-artists" className="tv-section">
        <h2 id="tv-radio-artists" className="tv-subheading">
          {t("web.music.app.radio.artists")}
        </h2>
        <ul className="tv-grid" style={{ listStyle: "none" }}>
          {liked.length > 0 && (
            <li>
              <TvTile
                round
                title={t("web.music.app.radio.likedRadio")}
                art={<Heart aria-hidden="true" fill="currentColor" className="text-red-400" />}
                onSelect={startLiked}
                isDefault
              />
            </li>
          )}
          {(artists.data ?? []).map((artist, index) => (
            <li key={artist.person_id}>
              <TvTile
                round
                title={t("web.music.app.radio.artistRadio", { name: artist.name })}
                art={<ArtistCovers name={artist.name} urls={artist.poster_urls} />}
                onSelect={() =>
                  startRadio({
                    seed: { kind: "artist", artistId: artist.person_id },
                    title: artist.name,
                    href: buildMusicArtistHref(artist.person_id, libraryId),
                    libraryId,
                  })
                }
                isDefault={liked.length === 0 && index === 0}
              />
            </li>
          ))}
        </ul>
      </section>
      {(genres.data?.length ?? 0) > 0 && (
        <section aria-labelledby="tv-radio-genres" className="tv-section">
          <h2 id="tv-radio-genres" className="tv-subheading">
            {t("web.music.app.radio.genres")}
          </h2>
          <ul className="tv-grid" style={{ listStyle: "none" }}>
            {genres.data!.map((genre) => (
              <li key={genre.genre} style={{ display: "grid" }}>
                <button
                  type="button"
                  className="tv-genre"
                  aria-label={t("web.music.app.radio.genreRadio", { genre: genre.genre })}
                  onClick={() =>
                    startRadio({
                      seed: { kind: "genre", genre: genre.genre },
                      title: genre.genre,
                      href: "/listen/radio",
                      libraryId,
                    })
                  }
                >
                  <span dir="auto" className="tv-truncate">
                    {genre.genre}
                  </span>
                  <span className="tv-muted" style={{ fontWeight: 400, textTransform: "none" }}>
                    {t("web.music.album.trackCount", { count: genre.track_count })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * Browsing on the television: a row of tabs, and under it the home's rows,
 * the library's albums, artists and playlists, or the radios, as large tiles.
 */
export default function TvBrowse() {
  const t = useT();
  const navigate = useNavigate();
  const libraryId = useMusicAppLibraryId();
  const [searchParams, setSearchParams] = useSearchParams();
  const param = searchParams.get("tab");
  const tab: Tab = TABS.includes(param as Tab) ? (param as Tab) : "home";
  return (
    <>
      <div className="tv-topbar">
        <button
          type="button"
          className="tv-button tv-button-round"
          aria-label={t("web.music.player.nowPlaying")}
          title={t("web.music.player.nowPlaying")}
          onClick={() => void navigate(MUSIC_TV_PATH)}
        >
          <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
        </button>
        <div role="tablist" aria-label={t("web.music.tv.browse")} className="tv-row">
          {TABS.map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={entry === tab}
              className="tv-button"
              onClick={() =>
                setSearchParams(entry === "home" ? {} : { tab: entry }, { replace: true })
              }
            >
              {entry === "radio" && <Radio aria-hidden="true" />}
              {t(TAB_LABELS[entry])}
            </button>
          ))}
        </div>
      </div>
      {libraryId > 0 && (
        <div role="tabpanel">
          {tab === "home" && <HomeTab libraryId={libraryId} />}
          {tab === "albums" && <AlbumsTab libraryId={libraryId} />}
          {tab === "artists" && <ArtistsTab libraryId={libraryId} />}
          {tab === "playlists" && <PlaylistsTab />}
          {tab === "radio" && <RadioTab libraryId={libraryId} />}
        </div>
      )}
    </>
  );
}
