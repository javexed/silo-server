import { useMemo, useState } from "react";
import { Loader2, Play, Radio, Shuffle } from "lucide-react";
import { useParams, useSearchParams } from "react-router";
import { toast } from "sonner";

import { isNotFoundProblem } from "@/api/v2/request";
import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import MusicTrackList from "@/components/music/MusicTrackList";
import { ActionMenu } from "@/components/calm/ActionMenu";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import { useMusicHref } from "@/components/music/musicHref";
import PlayingBars from "@/components/music/PlayingBars";
import PageBack from "@/components/PageBack";
import PageUnavailable from "@/components/PageUnavailable";
import { parseOptionalLibraryId } from "@/components/sidebarItemNavigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMusicArtist } from "@/hooks/queries/music";
import {
  fetchMusicArtistTracks,
  useMusicArtistAlbums,
  useMusicArtistLooseTracks,
  useMusicArtistTopTracks,
  useRefreshMusicPlays,
} from "@/hooks/queries/musicAlbums";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { numberText, useT, type MessageKey } from "@/i18n";
import { hasArabicScript } from "@/lib/direction";
import {
  buildMusicArtistsHref,
  DISCOGRAPHY_GROUPS,
  groupDiscography,
  type DiscographyGroup,
} from "@/lib/music/albums";
import { musicTintStyle } from "@/lib/music/tint";
import {
  buildMusicArtistHref,
  playableTracks,
  randomTrackIndex,
  trackAlbumTitle,
  trackCoverTitle,
  type MusicTrack,
} from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { formatTime } from "@/player/utils/formatTime";

import "@/pages/music/music.css";

/** How many album covers the banner lines up. */
const BANNER_COVERS = 8;

const GROUP_LABELS: Record<DiscographyGroup, MessageKey> = {
  albums: "web.music.artist.groupAlbums",
  live: "web.music.artist.groupLive",
  compilations: "web.music.artist.groupCompilations",
  singles: "web.music.artist.groupSingles",
  appearsOn: "web.music.artist.groupAppearsOn",
};

/**
 * An album artist's page: a banner made of their album covers, Play and
 * Shuffle over everything of theirs, the tracks the profile plays most, and
 * their albums by kind of release.
 */
export default function MusicArtist() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const libraryId = parseOptionalLibraryId(searchParams.get("libraryId"));
  const t = useT();
  const resolve = useMusicHref();
  const music = useMusicPlaybackController();
  useRefreshMusicPlays();
  const { data: cachedArtist, isLoading, isFetching, error, refetch } = useMusicArtist(id);
  // A 404 outranks a cached artist, as on a person's page.
  const notFound = isNotFoundProblem(error);
  const artist = notFound ? undefined : cachedArtist;
  const albums = useMusicArtistAlbums(artist ? id : undefined, libraryId);
  const popular = useMusicArtistTopTracks(artist ? id : undefined, libraryId);
  // The artist's loose tracks: singles filed without an album.
  const singles = useMusicArtistLooseTracks(artist ? id : undefined, libraryId);
  const [pickedGroup, setPickedGroup] = useState<DiscographyGroup | null>(null);
  const [queueing, setQueueing] = useState<"play" | "shuffle" | null>(null);

  useDocumentTitle(
    notFound
      ? t("web.music.artist.notFoundTitle")
      : (artist?.name ?? t("web.music.artist.fallbackTitle")),
  );

  const groups = useMemo(() => groupDiscography(albums.data ?? []), [albums.data]);
  const offered = DISCOGRAPHY_GROUPS.filter((group) => groups[group].length > 0);
  const group = pickedGroup && offered.includes(pickedGroup) ? pickedGroup : offered[0];
  const own = useMemo(
    () => (albums.data ?? []).filter((album) => !album.appears_on),
    [albums.data],
  );
  const plays = own.reduce((total, album) => total + (album.play_count ?? 0), 0);
  // Albums with art lead the banner; placeholder covers fill what is left.
  const banner = useMemo(
    () =>
      [
        ...own.filter((album) => album.poster_url),
        ...own.filter((album) => !album.poster_url),
      ].slice(0, BANNER_COVERS),
    [own],
  );

  if (isLoading) {
    return (
      <div className="page-shell pt-8 sm:pt-10" aria-busy="true">
        <span className="sr-only">{t("web.music.artist.loading")}</span>
        <Skeleton className="mt-10 h-40 rounded-xl sm:mt-12" />
        <Skeleton className="mt-6 h-9 w-56 rounded" />
      </div>
    );
  }

  if (!artist || !id) {
    if (error && !notFound) {
      return (
        <PageUnavailable
          title={t("web.music.artist.loadFailedTitle")}
          description={loadErrorDescription(error)}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      );
    }
    return (
      <PageUnavailable
        title={t("web.music.artist.unavailableTitle")}
        description={t("web.music.artist.unavailableBody")}
      />
    );
  }

  const source = {
    kind: "artist" as const,
    title: artist.name,
    href: buildMusicArtistHref(id, libraryId),
  };
  const playAll = async (shuffle: boolean) => {
    setQueueing(shuffle ? "shuffle" : "play");
    try {
      const queue = playableTracks(await fetchMusicArtistTracks(id, libraryId));
      if (queue.length > 0) {
        music?.playTracks(queue, shuffle ? randomTrackIndex(queue) : 0, { shuffle, source });
      }
    } catch (err) {
      toast.error(t("web.music.artist.playFailed"), { description: loadErrorDescription(err) });
    } finally {
      setQueueing(null);
    }
  };
  const popularQueue = playableTracks((popular.data ?? []).map((entry) => entry.track));
  const playPopular = (track: MusicTrack) => {
    const index = popularQueue.findIndex((entry) => entry.contentId === track.contentId);
    if (index >= 0) music?.playTracks(popularQueue, index, { source });
  };
  const facts = [
    own.length > 0 ? t("web.music.artist.albumsInLibrary", { count: own.length }) : "",
    plays > 0 ? t("web.music.artist.plays", { count: plays }) : "",
  ].filter(Boolean);
  const hasSingles = (singles.data?.length ?? 0) > 0;
  const nothingToPlay = albums.isSuccess && own.length === 0 && singles.isSuccess && !hasSingles;
  const singlesQueue = playableTracks(singles.data ?? []);
  const playSingle = (track: MusicTrack) => {
    const index = singlesQueue.findIndex((entry) => entry.contentId === track.contentId);
    if (index >= 0) music?.playTracks(singlesQueue, index, { source });
  };
  // An artist the library has only singles of has no discography to show.
  const onlySingles = albums.isSuccess && albums.data.length === 0 && hasSingles;

  return (
    <div>
      <header
        className="relative isolate flex min-h-64 items-end overflow-hidden sm:min-h-80"
        style={musicTintStyle(banner[0]?.poster_thumbhash, banner[0]?.title ?? artist?.name)}
      >
        <div aria-hidden="true" className="music-hero absolute inset-0 -z-20 flex">
          {banner.map((album) =>
            album.poster_url ? (
              <img
                key={album.album_id}
                src={album.poster_url}
                alt=""
                className="h-full min-w-0 flex-1 object-cover"
              />
            ) : (
              <div key={album.album_id} className="relative min-w-0 flex-1">
                <MusicCoverPlaceholder title={album.title} />
              </div>
            ),
          )}
        </div>
        <div aria-hidden="true" className="music-banner-scrim absolute inset-0 -z-10" />
        <PageBack to={resolve(libraryId ? buildMusicArtistsHref(libraryId) : "/")} />
        <div className="page-shell grid grid-cols-[minmax(0,1fr)] gap-2 pt-20 pb-6">
          <p className="hero-eyebrow">{t("web.music.artist.eyebrow")}</p>
          <h1
            dir="auto"
            className="font-display text-4xl leading-[1.02] font-extrabold tracking-[-0.03em] text-balance sm:text-6xl lg:text-7xl"
            data-cursive={hasArabicScript(artist.name) || undefined}
          >
            {artist.name}
          </h1>
          {facts.length > 0 && <p className="text-foreground/80 text-sm">{facts.join(" · ")}</p>}
        </div>
      </header>

      <div className="page-shell grid grid-cols-[minmax(0,1fr)] gap-9 pt-2 pb-12">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void playAll(false)}
            disabled={queueing !== null || nothingToPlay}
            aria-label={t("web.music.artist.playAll", { name: artist.name })}
            title={t("web.music.album.play")}
            className="size-14 shrink-0 rounded-full p-0"
          >
            {queueing === "play" ? (
              <Loader2 className="size-6 animate-spin" />
            ) : (
              <Play className="size-6 translate-x-px fill-current" />
            )}
          </Button>
          <Button
            variant="outline"
            onClick={() => void playAll(true)}
            disabled={queueing !== null || nothingToPlay}
            className="h-11 gap-2 rounded-full px-5"
          >
            {queueing === "shuffle" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Shuffle className="size-4" />
            )}
            {t("web.music.artist.shuffleAll")}
          </Button>
          <ActionMenu
            label={t("web.music.album.moreActions", { title: artist.name })}
            items={[
              {
                key: "radio",
                label: t("web.music.radio.start"),
                icon: Radio,
                disabled: nothingToPlay,
                onSelect: () =>
                  music?.startRadio({
                    seed: { kind: "artist", artistId: id },
                    title: artist.name,
                    href: source.href,
                    libraryId,
                  }),
              },
            ]}
            triggerClassName="size-11 rounded-full"
          />
        </div>

        {popular.data && popular.data.length > 0 && (
          <section aria-labelledby="music-artist-popular" className="grid max-w-4xl gap-3">
            <h2 id="music-artist-popular" className="font-display text-xl font-bold tracking-tight">
              {t("web.music.artist.popular")}
            </h2>
            <ol className="grid gap-0.5">
              {popular.data.map(({ track, playCount }, index) => {
                const current = music?.currentTrack?.contentId === track.contentId;
                return (
                  <li key={track.contentId}>
                    <button
                      type="button"
                      onClick={() => playPopular(track)}
                      disabled={track.fileId <= 0}
                      aria-current={current ? "true" : undefined}
                      className={cn(
                        "grid min-h-14 w-full grid-cols-[1.5rem_3rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-1.5 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:grid-cols-[1.5rem_3rem_minmax(0,1fr)_auto_3rem]",
                        current ? "bg-primary/15 hover:bg-primary/20" : "hover:bg-muted/50",
                      )}
                    >
                      <span
                        className={cn(
                          "flex justify-end text-sm tabular-nums",
                          current ? "text-primary" : "text-muted-foreground",
                        )}
                      >
                        {current ? <PlayingBars paused={!music?.playing} /> : numberText(index + 1)}
                      </span>
                      <span className="bg-muted relative size-12 overflow-hidden rounded-md">
                        {track.posterUrl ? (
                          <img
                            src={track.posterUrl}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <MusicCoverPlaceholder title={trackCoverTitle(track)} />
                        )}
                      </span>
                      <span className="grid min-w-0 gap-0.5">
                        <span
                          dir="auto"
                          className={cn("truncate text-sm font-medium", current && "text-primary")}
                        >
                          {track.title}
                        </span>
                        <span dir="auto" className="text-muted-foreground truncate text-xs">
                          {trackAlbumTitle(track) || t("web.music.artist.singles")}
                        </span>
                      </span>
                      <span className="text-muted-foreground text-xs whitespace-nowrap">
                        {t("web.music.artist.plays", { count: playCount })}
                      </span>
                      <span
                        dir="ltr"
                        className="text-muted-foreground text-end text-xs tabular-nums max-sm:hidden"
                      >
                        {track.durationSeconds > 0 ? formatTime(track.durationSeconds) : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {!onlySingles && (
          <section aria-labelledby="music-artist-discography" className="grid gap-4">
            <h2
              id="music-artist-discography"
              className="font-display text-xl font-bold tracking-tight"
            >
              {t("web.music.artist.discography")}
            </h2>
            {albums.isError && !albums.data ? (
              <PageUnavailable
                title={t("web.music.artist.albumsLoadFailed")}
                description={loadErrorDescription(albums.error)}
                onRetry={() => void albums.refetch()}
                retrying={albums.isFetching}
              />
            ) : !albums.data ? (
              <div
                aria-busy="true"
                className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-5"
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-square rounded-lg" />
                ))}
              </div>
            ) : !group ? (
              <p className="text-muted-foreground py-6 text-sm">{t("web.music.artist.noAlbums")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {offered.map((entry) => (
                    <button
                      key={entry}
                      type="button"
                      aria-pressed={entry === group}
                      onClick={() => setPickedGroup(entry)}
                      className={cn(
                        "flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
                        entry === group
                          ? "bg-primary text-primary-foreground"
                          : "bg-surface-raised text-foreground hover:bg-muted",
                      )}
                    >
                      {t(GROUP_LABELS[entry])}
                      <span className={entry === group ? "opacity-70" : "text-muted-foreground"}>
                        {numberText(groups[entry].length)}
                      </span>
                    </button>
                  ))}
                </div>
                <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-5 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
                  {groups[group].map((album) => (
                    <li key={album.album_id} className="min-w-0">
                      <MusicAlbumCard
                        album={album}
                        libraryId={libraryId}
                        subtitle={
                          group === "appearsOn"
                            ? album.artist
                            : album.year
                              ? numberText(album.year)
                              : ""
                        }
                      />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {hasSingles && (
          <section aria-labelledby="music-artist-singles" className="grid max-w-4xl gap-3">
            <h2 id="music-artist-singles" className="font-display text-xl font-bold tracking-tight">
              {t("web.music.artist.singles")}
            </h2>
            <MusicTrackList
              tracks={singles.data ?? []}
              label={t("web.music.artist.singles")}
              currentTrackId={music?.currentTrack?.contentId}
              playing={Boolean(music?.playing)}
              onPlay={playSingle}
            />
          </section>
        )}
      </div>
    </div>
  );
}
