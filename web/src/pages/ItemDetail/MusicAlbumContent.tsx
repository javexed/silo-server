import { useMemo, useState } from "react";
import { Heart, ListPlus, Pause, Play, Shuffle, Volume2 } from "lucide-react";
import type { EpisodeListItem, ItemDetail } from "@/api/types";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import AddToPlaylistDialog from "@/components/music/AddToPlaylistDialog";
import { TrackLikeButton, TrackMenu } from "@/components/music/TrackActions";
import PageBack from "@/components/PageBack";
import PageUnavailable from "@/components/PageUnavailable";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToggleFavorite } from "@/hooks/queries/favorites";
import { useMusicAlbumDiscs } from "@/hooks/queries/music";
import { useAmbientColor } from "@/hooks/useAmbientColor";
import { numberText, useAppLanguage, useT } from "@/i18n";
import { formatHoursMinutes } from "@/lib/audiobooks/duration";
import {
  albumArtistOf,
  albumQueue,
  buildMusicArtistHref,
  isPlayableTrack,
  trackDurationSeconds,
  type MusicDisc,
  type MusicTrack,
} from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { formatTime } from "@/player/utils/formatTime";

import "@/pages/audiobooks/audiobooks.css";

const SKELETON_ROWS = 8;

function TrackRow({
  track,
  queued,
  showArtist,
  current,
  playing,
  onPlay,
}: {
  track: EpisodeListItem;
  /** The track as the player queues it; absent when it has no file to play. */
  queued?: MusicTrack;
  showArtist: boolean;
  current: boolean;
  playing: boolean;
  onPlay: () => void;
}) {
  const t = useT();
  const playable = isPlayableTrack(track);
  const seconds = trackDurationSeconds(track);
  return (
    <li
      className={cn(
        "flex items-center rounded-lg transition-colors",
        current ? "bg-primary/15 hover:bg-primary/20" : playable && "hover:bg-muted/50",
      )}
    >
      <button
        type="button"
        onClick={onPlay}
        disabled={!playable}
        aria-current={current ? "true" : undefined}
        title={playable ? undefined : t("web.music.album.trackUnavailable")}
        className="grid min-w-0 flex-1 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-2.5 text-start disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span
          className={cn(
            "flex justify-end text-xs tabular-nums",
            current ? "text-primary" : "text-muted-foreground",
          )}
        >
          {current && playing ? (
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            numberText(track.episode_number)
          )}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span dir="auto" className="truncate text-sm font-medium">
            {track.title}
          </span>
          {showArtist && track.artist && (
            <span dir="auto" className="text-muted-foreground truncate text-xs">
              {track.artist}
            </span>
          )}
        </span>
        {seconds > 0 && (
          <span dir="ltr" className="text-muted-foreground text-xs tabular-nums">
            {formatTime(seconds)}
          </span>
        )}
      </button>
      {queued && (
        <>
          <TrackLikeButton track={queued} />
          <TrackMenu track={queued} albumLink={false} />
        </>
      )}
    </li>
  );
}

export default function MusicAlbumContent({
  item,
  libraryId,
}: {
  item: ItemDetail & { type: "music_album" };
  libraryId?: number;
}) {
  const t = useT();
  // The album's length comes from a plain helper; follow language changes.
  useAppLanguage();
  const music = useMusicPlaybackController();
  const { discs, isLoading, isError, error, isFetching, refetch } = useMusicAlbumDiscs(
    item.content_id,
    libraryId,
  );
  useAmbientColor(item.poster_thumbhash);
  const isFavorite = item.user_state?.is_favorite ?? false;
  const { mutate: toggleFavorite } = useToggleFavorite(item.content_id);
  const [addingToPlaylist, setAddingToPlaylist] = useState(false);

  const albumArtist = albumArtistOf(item);
  const queue = useMemo(
    () => (discs ? albumQueue(item, discs, libraryId) : []),
    [discs, item, libraryId],
  );
  const queuedById = useMemo(
    () => new Map(queue.map((track) => [track.contentId, track])),
    [queue],
  );
  const trackCount = discs?.reduce((count, disc) => count + disc.tracks.length, 0) ?? 0;
  const totalSeconds = queue.reduce((total, track) => total + track.durationSeconds, 0);
  const currentTrackId =
    music?.currentTrack?.albumId === item.content_id ? music.currentTrack.contentId : null;
  const albumIsQueued = currentTrackId !== null;
  const albumIsPlaying = albumIsQueued && Boolean(music?.playing);

  const playFrom = (trackId: string) => {
    const index = queue.findIndex((track) => track.contentId === trackId);
    if (index >= 0) music?.playTracks(queue, index);
  };
  const handlePlay = () => {
    if (albumIsQueued) music?.togglePlay();
    else music?.playTracks(queue, 0);
  };
  const handleShuffle = () => {
    music?.playTracks(queue, Math.floor(Math.random() * queue.length), { shuffle: true });
  };

  const facts = [
    item.year > 0 ? numberText(item.year) : "",
    trackCount > 0 ? t("web.music.album.trackCount", { count: trackCount }) : "",
    totalSeconds > 0 ? formatHoursMinutes(totalSeconds) : "",
  ].filter(Boolean);

  const renderDisc = (disc: MusicDisc) => (
    <ol className="grid gap-0.5">
      {disc.tracks.map((track) => (
        <TrackRow
          key={track.content_id}
          track={track}
          queued={queuedById.get(track.content_id)}
          // A track names its artist when it is not the album's, as on a compilation.
          showArtist={track.artist !== albumArtist?.name}
          current={track.content_id === currentTrackId}
          playing={albumIsPlaying}
          onPlay={() => playFrom(track.content_id)}
        />
      ))}
    </ol>
  );

  return (
    <div className="relative isolate">
      <div aria-hidden="true" className="audiobook-tint" />
      <PageBack to={libraryId ? `/library/${libraryId}?tab=library` : "/"} />

      <div className="page-shell-wide audiobook-detail-grid pt-16 pb-14 sm:pt-20 lg:pt-24">
        <div className="audiobook-detail-side">
          <div className="audiobook-detail-cover overflow-hidden rounded-xl shadow-[0_24px_48px_-20px_rgb(0_0_0/0.85)] lg:rounded-2xl">
            <MediaCardArtwork
              src={item.poster_url}
              alt={item.title}
              mediaType="music_album"
              thumbhash={item.poster_thumbhash}
              square
              scrim="none"
              priority
            />
          </div>

          <div className="audiobook-detail-actions flex items-center gap-2">
            <Button
              onClick={handlePlay}
              disabled={queue.length === 0}
              size="lg"
              className="min-w-0 flex-1 gap-2 rounded-full"
            >
              {albumIsPlaying ? (
                <Pause className="h-4 w-4 shrink-0 fill-current" />
              ) : (
                <Play className="h-4 w-4 shrink-0 fill-current" />
              )}
              <span className="truncate">
                {albumIsPlaying ? t("web.music.album.pause") : t("web.music.album.play")}
              </span>
            </Button>
            {/* Icons beside Play: the column is too narrow for three labels. */}
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={handleShuffle}
              disabled={queue.length === 0}
              title={t("web.music.album.shuffle")}
              aria-label={t("web.music.album.shuffle")}
              className="shrink-0 rounded-full"
            >
              <Shuffle className="h-4 w-4" />
            </Button>
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={() => toggleFavorite(isFavorite)}
              aria-pressed={isFavorite}
              title={
                isFavorite ? t("web.detail.actions.unfavorite") : t("web.detail.actions.favorite")
              }
              aria-label={
                isFavorite
                  ? t("web.detail.actions.removeFromFavorites")
                  : t("web.detail.actions.addToFavorites")
              }
              className="shrink-0 rounded-full"
            >
              <Heart className={cn("h-4 w-4", isFavorite && "fill-current text-red-400")} />
            </Button>
            <Button
              variant="secondary"
              size="icon-lg"
              onClick={() => setAddingToPlaylist(true)}
              disabled={queue.length === 0}
              title={t("web.music.playlist.addAlbumTo")}
              aria-label={t("web.music.playlist.addAlbumTo")}
              className="shrink-0 rounded-full"
            >
              <ListPlus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <header className="audiobook-detail-head grid grid-cols-[minmax(0,1fr)] gap-1.5 lg:gap-2 lg:pt-3">
          <h1 className="bidi-text font-display text-2xl leading-[1.08] font-extrabold tracking-[-0.03em] text-balance sm:text-4xl lg:mb-1 lg:text-5xl">
            {item.title}
          </h1>
          {albumArtist &&
            (albumArtist.personId ? (
              <ViewTransitionLink
                to={buildMusicArtistHref(albumArtist.personId, libraryId)}
                dir="auto"
                className="text-foreground w-fit text-sm font-semibold hover:underline sm:text-base"
              >
                {albumArtist.name}
              </ViewTransitionLink>
            ) : (
              <p dir="auto" className="text-foreground text-sm font-semibold sm:text-base">
                {albumArtist.name}
              </p>
            ))}
          {facts.length > 0 && <p className="text-muted-foreground text-sm">{facts.join(" · ")}</p>}
        </header>

        <div className="audiobook-detail-body grid grid-cols-[minmax(0,1fr)] gap-8">
          {isError && !discs ? (
            <PageUnavailable
              title={t("web.music.album.tracksLoadFailed")}
              description={loadErrorDescription(error)}
              onRetry={refetch}
              retrying={isFetching}
            />
          ) : isLoading || !discs ? (
            <div aria-busy="true" className="grid gap-2">
              <span className="sr-only">{t("web.music.album.loadingTracks")}</span>
              {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
                <Skeleton key={i} className="h-11 rounded-lg" />
              ))}
            </div>
          ) : discs.length === 1 ? (
            <section aria-label={t("web.music.album.tracksHeading")}>
              {renderDisc(discs[0]!)}
            </section>
          ) : (
            discs.map((disc) => {
              const headingId = `music-disc-${disc.number}`;
              return (
                <section key={disc.number} aria-labelledby={headingId}>
                  <h2
                    id={headingId}
                    className="text-muted-foreground mb-2 px-3 text-xs font-semibold tracking-[0.14em] uppercase"
                  >
                    {t("web.music.album.disc", { number: disc.number })}
                  </h2>
                  {renderDisc(disc)}
                </section>
              );
            })
          )}
        </div>
      </div>
      {addingToPlaylist && (
        <AddToPlaylistDialog
          open
          onOpenChange={setAddingToPlaylist}
          addition={{ albumId: item.content_id }}
          subject={item.title}
        />
      )}
    </div>
  );
}
