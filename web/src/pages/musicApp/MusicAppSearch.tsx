import { useMemo } from "react";
import { useSearchParams } from "react-router";

import ArtistCovers from "@/components/music/ArtistCovers";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import { useMusicHref } from "@/components/music/musicHref";
import MusicShelf, { SHELF_CARD_CLASS } from "@/components/music/MusicShelf";
import MusicTrackSearchResults from "@/components/music/MusicTrackSearchResults";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { useMusicArtists } from "@/hooks/queries/music";
import { useMusicLibraryAlbums } from "@/hooks/queries/musicAlbums";
import { useMusicTrackSearch } from "@/hooks/queries/musicTracks";
import { useDebounce } from "@/hooks/useDebounce";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { buildMusicArtistHref } from "@/lib/music/tracks";
import { useMusicAppLibraryId } from "./musicLibraryChoice";
import MusicAppSearchBox from "./MusicAppSearchBox";

/** How many artists and albums a search shows; the library has the rest. */
const RESULT_LIMIT = 12;

/** The app's search: the artists, albums and songs that match what is typed. */
export default function MusicAppSearch() {
  const t = useT();
  const title = t("web.music.app.nav.search");
  useDocumentTitle(title);
  const resolve = useMusicHref();
  const libraryId = useMusicAppLibraryId();
  const [searchParams] = useSearchParams();
  const q = useDebounce((searchParams.get("q") ?? "").trim(), 250);
  const searching = q !== "";
  const artists = useMusicArtists(searching ? libraryId : 0, "name", q);
  const albums = useMusicLibraryAlbums(libraryId, { sort: "title", search: q, enabled: searching });
  const tracks = useMusicTrackSearch(q);
  const artistHits = useMemo(
    () => (artists.data?.pages[0]?.items ?? []).slice(0, RESULT_LIMIT),
    [artists.data?.pages],
  );
  const albumHits = useMemo(
    () => (albums.data?.pages[0]?.items ?? []).slice(0, RESULT_LIMIT),
    [albums.data?.pages],
  );
  const trackHits = tracks.data ?? [];
  const settled = searching && !artists.isLoading && !albums.isLoading && !tracks.isLoading;
  const nothing =
    settled && artistHits.length === 0 && albumHits.length === 0 && trackHits.length === 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 px-4 py-6 sm:px-6 lg:px-10">
      <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
      {/* A wide window has the box in its header. */}
      <MusicAppSearchBox className="lg:hidden" autoFocus />

      <div aria-live="polite" className="sr-only">
        {nothing ? t("web.music.app.search.noMatch", { query: q }) : ""}
      </div>
      {!searching ? (
        <p className="text-muted-foreground text-sm">{t("web.music.app.search.hint")}</p>
      ) : nothing ? (
        <p className="text-muted-foreground text-sm">
          {t("web.music.app.search.noMatch", { query: q })}
        </p>
      ) : (
        <>
          {artistHits.length > 0 && (
            <MusicShelf title={t("web.music.search.artists")}>
              {artistHits.map((artist) => (
                <li key={artist.person_id} className={SHELF_CARD_CLASS}>
                  <ViewTransitionLink
                    to={resolve(buildMusicArtistHref(artist.person_id, libraryId))}
                    className="grid content-start gap-0.5 rounded-xl text-center"
                  >
                    <ArtistCovers name={artist.name} urls={artist.poster_urls} />
                    <span dir="auto" className="mt-2 truncate text-sm font-semibold tracking-tight">
                      {artist.name}
                    </span>
                  </ViewTransitionLink>
                </li>
              ))}
            </MusicShelf>
          )}
          {albumHits.length > 0 && (
            <MusicShelf title={t("web.music.browse.albumsTab")}>
              {albumHits.map((album) => (
                <li key={album.album_id} className={SHELF_CARD_CLASS}>
                  <MusicAlbumCard album={album} libraryId={libraryId} />
                </li>
              ))}
            </MusicShelf>
          )}
          {trackHits.length > 0 && <MusicTrackSearchResults tracks={trackHits} />}
        </>
      )}
    </div>
  );
}
