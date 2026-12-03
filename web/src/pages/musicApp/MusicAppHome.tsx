import { JumpTileLink } from "@/components/music/MusicHome";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import { useMusicJumpTiles } from "@/components/music/musicJumpTiles";
import MusicShelf, { SHELF_CARD_CLASS } from "@/components/music/MusicShelf";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import PageUnavailable from "@/components/PageUnavailable";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useMusicAlbumShelf,
  useMusicRadioArtists,
  useRefreshMusicPlays,
} from "@/hooks/queries/musicAlbums";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT, type MessageKey } from "@/i18n";
import type { MusicAlbum } from "@/lib/music/albums";
import { musicAppHref, musicAppLibraryHref } from "@/lib/music/app";
import { cn } from "@/lib/utils";
import { useMusicAppLibraryId } from "./musicLibraryChoice";
import { ArtistRadioTile } from "./RadioTiles";

/** How many quick picks the home opens with. */
const QUICK_PICKS = 6;
/** How many radios the home offers; the Radio page has the rest. */
const HOME_RADIOS = 6;

function greetingKey(hour: number): MessageKey {
  if (hour < 12) return "web.music.app.home.morning";
  return hour < 18 ? "web.music.app.home.afternoon" : "web.music.app.home.evening";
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
 * The app's home: what to put on now. The albums and playlists played last as
 * quick picks, the albums to go back to, radios from the artists the profile
 * plays most, and the albums it has not played for a while.
 */
export default function MusicAppHome() {
  const t = useT();
  useDocumentTitle(t("web.music.app.name"));
  useRefreshMusicPlays();
  const libraryId = useMusicAppLibraryId();
  const quick = useMusicJumpTiles(libraryId, QUICK_PICKS);
  const played = useMusicAlbumShelf("played", libraryId);
  const added = useMusicAlbumShelf("added", libraryId);
  const rediscover = useMusicAlbumShelf("rediscover", libraryId);
  const radios = useMusicRadioArtists(libraryId);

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

  const loading = played.isLoading || added.isLoading;
  const nothingPlayed = !loading && (played.data?.length ?? 0) === 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-9 px-4 py-6 sm:px-6 lg:px-10">
      <section aria-labelledby="music-app-greeting" className="grid gap-4">
        <h1
          id="music-app-greeting"
          className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl"
        >
          {t(greetingKey(new Date().getHours()))}
        </h1>
        {loading ? (
          <div aria-busy="true" className="music-app-quick-picks">
            <span className="sr-only">{t("web.music.home.loading")}</span>
            {Array.from({ length: QUICK_PICKS }).map((_, i) => (
              <Skeleton key={i} className="h-16 rounded-lg" />
            ))}
          </div>
        ) : (
          quick.length > 0 && (
            <ul className="music-app-quick-picks list-none">
              {quick.map((tile) => (
                <li key={tile.key} className="min-w-0">
                  <JumpTileLink tile={tile} />
                </li>
              ))}
            </ul>
          )
        )}
        {nothingPlayed && (
          <p className="text-muted-foreground text-sm">{t("web.music.home.nothingPlayed")}</p>
        )}
      </section>

      <AlbumShelf
        title={t("web.music.home.jumpBackIn")}
        albums={played.data}
        libraryId={libraryId}
        action={{ label: t("web.music.home.showAll"), to: musicAppLibraryHref("albums") }}
      />

      {radios.data && radios.data.length > 0 && (
        <MusicShelf
          title={t("web.music.app.home.radioForYou")}
          action={{ label: t("web.music.home.showAll"), to: musicAppHref("radio") }}
        >
          {radios.data.slice(0, HOME_RADIOS).map((artist) => (
            <li key={artist.person_id} className={cn(SHELF_CARD_CLASS, "flex")}>
              <ArtistRadioTile artist={artist} libraryId={libraryId} className="w-full" />
            </li>
          ))}
        </MusicShelf>
      )}

      {nothingPlayed && (
        <AlbumShelf
          title={t("web.music.home.recentlyAdded")}
          albums={added.data}
          libraryId={libraryId}
          action={{ label: t("web.music.home.showAll"), to: musicAppLibraryHref("albums") }}
        />
      )}

      <AlbumShelf
        title={t("web.music.app.home.notPlayedInAWhile")}
        albums={rediscover.data}
        libraryId={libraryId}
      />
    </div>
  );
}
