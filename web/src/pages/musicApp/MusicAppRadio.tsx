import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import { Skeleton } from "@/components/ui/skeleton";
import { useMusicGenres, useMusicRadioArtists } from "@/hooks/queries/musicAlbums";
import { useLikedTracks } from "@/hooks/queries/musicTracks";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { useMusicAppLibraryId } from "./musicLibraryChoice";
import { ArtistRadioTile, GenreRadioButton, LikedRadioButton } from "./RadioTiles";

/**
 * Where a radio can start: the artists the profile plays most, the genres of
 * the library's tracks, and the profile's liked songs. A radio plays music
 * like what it starts from, and goes on until it is stopped.
 */
export default function MusicAppRadio() {
  const t = useT();
  const title = t("web.music.app.nav.radio");
  useDocumentTitle(title);
  const libraryId = useMusicAppLibraryId();
  const artists = useMusicRadioArtists(libraryId);
  const genres = useMusicGenres(libraryId);
  const liked = useLikedTracks();

  if (artists.isError && !artists.data) {
    return (
      <PageUnavailable
        title={t("web.music.home.loadFailed")}
        description={loadErrorDescription(artists.error)}
        onRetry={() => void artists.refetch()}
        retrying={artists.isFetching}
      />
    );
  }

  const likedTracks = liked.data ?? [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-9 px-4 py-6 sm:px-6 lg:px-10">
      <div className="grid gap-1">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
        <p className="text-muted-foreground text-sm">{t("web.music.app.radio.intro")}</p>
      </div>

      {likedTracks.length > 0 && (
        <section aria-labelledby="music-radio-liked" className="grid gap-3">
          <h2 id="music-radio-liked" className="font-display text-xl font-bold tracking-tight">
            {t("web.music.app.radio.fromLiked")}
          </h2>
          <LikedRadioButton liked={likedTracks} />
        </section>
      )}

      <section aria-labelledby="music-radio-artists" className="grid gap-3">
        <h2 id="music-radio-artists" className="font-display text-xl font-bold tracking-tight">
          {t("web.music.app.radio.artists")}
        </h2>
        {artists.isLoading ? (
          <div aria-busy="true" className="music-app-radio-grid">
            <span className="sr-only">{t("web.music.home.loading")}</span>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square w-full rounded-full" />
            ))}
          </div>
        ) : (artists.data?.length ?? 0) === 0 ? (
          <p className="text-muted-foreground text-sm">{t("web.music.artists.empty")}</p>
        ) : (
          <ul className="music-app-radio-grid list-none">
            {artists.data!.map((artist) => (
              <li key={artist.person_id} className="flex min-w-0">
                <ArtistRadioTile artist={artist} libraryId={libraryId} className="w-full" />
              </li>
            ))}
          </ul>
        )}
      </section>

      {genres.data && genres.data.length > 0 && (
        <section aria-labelledby="music-radio-genres" className="grid gap-3">
          <h2 id="music-radio-genres" className="font-display text-xl font-bold tracking-tight">
            {t("web.music.app.radio.genres")}
          </h2>
          <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
            {genres.data.map((genre) => (
              <li key={genre.genre} className="grid min-w-0">
                <GenreRadioButton
                  genre={genre.genre}
                  trackCount={genre.track_count}
                  libraryId={libraryId}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
