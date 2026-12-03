import { useMemo, useState } from "react";
import { Heart, ListEnd, ListPlus, Mic2, Pause, Play, Radio, Shuffle } from "lucide-react";
import { useNavigate } from "react-router";
import type { EpisodeListItem, ItemDetail } from "@/api/types";
import { ActionMenu, type ActionMenuItem } from "@/components/calm/ActionMenu";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MediaCardArtwork from "@/components/MediaCardArtwork";
import AddToPlaylistDialog from "@/components/music/AddToPlaylistDialog";
import MusicAlbumCard from "@/components/music/MusicAlbumCard";
import { useMusicHref } from "@/components/music/musicHref";
import MusicShelf, { SHELF_CARD_CLASS } from "@/components/music/MusicShelf";
import PlayingBars from "@/components/music/PlayingBars";
import { TrackLikeButton, TrackMenu } from "@/components/music/TrackActions";
import PageBack from "@/components/PageBack";
import PageUnavailable from "@/components/PageUnavailable";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToggleFavorite } from "@/hooks/queries/favorites";
import { useMusicAlbumDiscs } from "@/hooks/queries/music";
import { useMusicArtistAlbums } from "@/hooks/queries/musicAlbums";
import { useAmbientColor } from "@/hooks/useAmbientColor";
import { numberText, useAppLanguage, useT } from "@/i18n";
import { formatHoursMinutes } from "@/lib/audiobooks/duration";
import { buildMusicAlbumHref, buildMusicHomeHref } from "@/lib/music/albums";
import { musicTintStyle } from "@/lib/music/tint";
import {
  albumArtistOf,
  albumQueue,
  buildMusicArtistHref,
  isPlayableTrack,
  randomTrackIndex,
  trackDurationSeconds,
  type MusicDisc,
  type MusicTrack,
} from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { formatTime } from "@/player/utils/formatTime";

import "@/pages/music/music.css";

const SKELETON_ROWS = 8;
/** How many other albums of the artist the row under the tracks shows. */
const MORE_BY_LIMIT = 12;

function TrackRow({
  track,
  queued,
  artist,
  current,
  playing,
  onPlay,
}: {
  track: EpisodeListItem;
  /** The track as the player queues it; absent when it has no file to play. */
  queued?: MusicTrack;
  /** The line under the title: the track's artist, or the album's. */
  artist?: string;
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
        "flex min-h-14 items-center rounded-lg transition-colors",
        current ? "bg-primary/15 hover:bg-primary/20" : playable && "hover:bg-muted/50",
      )}
    >
      <button
        type="button"
        onClick={onPlay}
        disabled={!playable}
        aria-current={current ? "true" : undefined}
        title={playable ? undefined : t("web.music.album.trackUnavailable")}
        className="grid min-h-14 min-w-0 flex-1 grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 rounded-lg px-3 py-2 text-start disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span
          className={cn(
            "flex justify-end text-sm tabular-nums",
            current ? "text-primary" : "text-muted-foreground",
          )}
        >
          {current ? <PlayingBars paused={!playing} /> : numberText(track.episode_number)}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span
            dir="auto"
            className={cn("truncate text-sm font-medium", current && "text-primary")}
          >
            {track.title}
          </span>
          {artist && (
            <span dir="auto" className="text-muted-foreground truncate text-xs">
              {artist}
            </span>
          )}
        </span>
      </button>
      {queued && <TrackLikeButton track={queued} />}
      <span dir="ltr" className="text-muted-foreground w-11 shrink-0 text-end text-xs tabular-nums">
        {seconds > 0 ? formatTime(seconds) : ""}
      </span>
      {queued && <TrackMenu track={queued} albumLink={false} />}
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
  const navigate = useNavigate();
  const resolve = useMusicHref();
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
  const artistHref = albumArtist?.personId
    ? resolve(buildMusicArtistHref(albumArtist.personId, libraryId))
    : null;
  const artistAlbums = useMusicArtistAlbums(albumArtist?.personId || undefined, libraryId);
  const moreBy = useMemo(
    () =>
      (artistAlbums.data ?? [])
        .filter((album) => album.album_id !== item.content_id && !album.appears_on)
        // The discography comes oldest first; show the newest albums.
        .reverse()
        .slice(0, MORE_BY_LIMIT),
    [artistAlbums.data, item.content_id],
  );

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
  const source = {
    kind: "album" as const,
    title: item.title,
    href: buildMusicAlbumHref(item.content_id, libraryId),
  };

  const playFrom = (trackId: string) => {
    const index = queue.findIndex((track) => track.contentId === trackId);
    if (index >= 0) music?.playTracks(queue, index, { source });
  };
  const handlePlay = () => {
    if (albumIsQueued) music?.togglePlay();
    else music?.playTracks(queue, 0, { source });
  };
  const handleShuffle = () => {
    music?.playTracks(queue, randomTrackIndex(queue), { shuffle: true, source });
  };

  const facts = [
    item.year > 0 ? numberText(item.year) : "",
    trackCount > 0 ? t("web.music.album.trackCount", { count: trackCount }) : "",
    totalSeconds > 0 ? formatHoursMinutes(totalSeconds) : "",
  ].filter(Boolean);

  const menuItems: ActionMenuItem[] = [
    {
      key: "queue",
      label: t("web.music.album.addToQueue"),
      icon: ListEnd,
      disabled: queue.length === 0,
      onSelect: () => music?.addToQueue(queue),
    },
  ];
  menuItems.push({
    key: "radio",
    label: t("web.music.radio.start"),
    icon: Radio,
    disabled: queue.length === 0,
    onSelect: () =>
      music?.startRadio({
        seed: { kind: "album", albumId: item.content_id },
        title: item.title,
        href: source.href,
        libraryId,
      }),
  });
  if (artistHref) {
    menuItems.push({
      key: "artist",
      label: t("web.music.album.goToArtist"),
      icon: Mic2,
      onSelect: () => void navigate(artistHref),
    });
  }

  const renderDisc = (disc: MusicDisc) => (
    <ol className="grid gap-0.5">
      {disc.tracks.map((track) => (
        <TrackRow
          key={track.content_id}
          track={track}
          queued={queuedById.get(track.content_id)}
          artist={track.artist || albumArtist?.name}
          current={track.content_id === currentTrackId}
          playing={albumIsPlaying}
          onPlay={() => playFrom(track.content_id)}
        />
      ))}
    </ol>
  );

  return (
    <div className="relative isolate">
      <header className="music-hero" style={musicTintStyle(item.poster_thumbhash, item.title)}>
        <PageBack to={resolve(libraryId ? buildMusicHomeHref(libraryId) : "/")} />
        <div className="page-shell-wide flex flex-wrap items-end gap-x-7 gap-y-5 pt-16 pb-7 sm:pt-20">
          <div className="w-40 shrink-0 overflow-hidden rounded-lg shadow-[0_24px_48px_-20px_rgb(0_0_0/0.85)] sm:w-52 lg:w-60">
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
          <div className="grid min-w-0 flex-1 basis-72 grid-cols-[minmax(0,1fr)] gap-2">
            <p className="hero-eyebrow">{t("web.music.itemType.album")}</p>
            <h1 className="bidi-text font-display text-3xl leading-[1.05] font-extrabold tracking-[-0.03em] text-balance sm:text-5xl lg:text-6xl">
              {item.title}
            </h1>
            <div className="text-foreground/80 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              {albumArtist &&
                (artistHref ? (
                  <ViewTransitionLink
                    to={artistHref}
                    dir="auto"
                    className="text-foreground -my-3 flex min-h-11 items-center font-bold hover:underline"
                  >
                    {albumArtist.name}
                  </ViewTransitionLink>
                ) : (
                  <span dir="auto" className="text-foreground font-bold">
                    {albumArtist.name}
                  </span>
                ))}
              {facts.length > 0 && <p>{facts.join(" · ")}</p>}
            </div>
          </div>
        </div>
      </header>

      <div className="page-shell-wide grid grid-cols-[minmax(0,1fr)] gap-8 pb-14">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={handlePlay}
            disabled={queue.length === 0}
            aria-label={albumIsPlaying ? t("web.music.album.pause") : t("web.music.album.play")}
            title={albumIsPlaying ? t("web.music.album.pause") : t("web.music.album.play")}
            className="size-14 shrink-0 rounded-full p-0"
          >
            {albumIsPlaying ? (
              <Pause className="size-6 fill-current" />
            ) : (
              <Play className="size-6 translate-x-px fill-current" />
            )}
          </Button>
          <Button
            variant="ghost"
            onClick={handleShuffle}
            disabled={queue.length === 0}
            title={t("web.music.album.shuffle")}
            aria-label={t("web.music.album.shuffle")}
            className="size-11 shrink-0 rounded-full p-0"
          >
            <Shuffle className="size-5" />
          </Button>
          <Button
            variant="ghost"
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
            className="size-11 shrink-0 rounded-full p-0"
          >
            <Heart className={cn("size-5", isFavorite && "fill-current text-red-400")} />
          </Button>
          <Button
            variant="ghost"
            onClick={() => setAddingToPlaylist(true)}
            disabled={queue.length === 0}
            title={t("web.music.playlist.addAlbumTo")}
            aria-label={t("web.music.playlist.addAlbumTo")}
            className="size-11 shrink-0 rounded-full p-0"
          >
            <ListPlus className="size-5" />
          </Button>
          <ActionMenu
            label={t("web.music.album.moreActions", { title: item.title })}
            items={menuItems}
            triggerClassName="size-11 rounded-full"
          />
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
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
                <Skeleton key={i} className="h-14 rounded-lg" />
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

        {albumArtist && artistHref && moreBy.length > 0 && (
          <MusicShelf
            title={t("web.music.album.moreBy", { artist: albumArtist.name })}
            action={{ label: t("web.music.album.showDiscography"), to: artistHref }}
          >
            {moreBy.map((album) => (
              <li key={album.album_id} className={SHELF_CARD_CLASS}>
                <MusicAlbumCard
                  album={album}
                  libraryId={libraryId}
                  subtitle={album.year ? numberText(album.year) : ""}
                />
              </li>
            ))}
          </MusicShelf>
        )}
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
