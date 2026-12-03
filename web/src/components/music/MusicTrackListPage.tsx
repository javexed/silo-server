import type { ReactNode } from "react";
import { Pause, Play, Shuffle } from "lucide-react";

import { useMusicHref } from "@/components/music/musicHref";
import PageBack from "@/components/PageBack";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppLanguage, useT } from "@/i18n";
import { formatHoursMinutes } from "@/lib/audiobooks/duration";
import { playableTracks, randomTrackIndex, type MusicTrack } from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import type { MusicQueueSource } from "@/pages/music/player/musicQueue";

const SKELETON_ROWS = 8;

/** What a track list page hands its list: which track is loaded, and how to play one. */
export interface TrackListPlayback {
  currentTrackId: string | null;
  playing: boolean;
  playFrom: (track: MusicTrack) => void;
}

/**
 * The frame of a page that is one list of tracks (a playlist, Liked songs):
 * its name, how much it holds, Play and Shuffle over the whole list, then the
 * list itself, which `children` draws once the tracks are read.
 */
export default function MusicTrackListPage({
  backTo,
  eyebrow,
  title,
  icon,
  tracks,
  loading,
  source,
  actions,
  empty,
  children,
}: {
  backTo: string;
  eyebrow: string;
  title: string;
  icon: ReactNode;
  /** Undefined until the list is read. */
  tracks: readonly MusicTrack[] | undefined;
  loading: boolean;
  /** What the player says a queue started here is playing from. */
  source?: MusicQueueSource;
  /** Buttons after Shuffle, e.g. a ⋯ menu. */
  actions?: ReactNode;
  /** Shown in place of the list when it has no tracks. */
  empty: ReactNode;
  children: (playback: TrackListPlayback) => ReactNode;
}) {
  const t = useT();
  // The total length comes from a plain helper; follow language changes.
  useAppLanguage();
  const music = useMusicPlaybackController();
  const resolve = useMusicHref();
  const queue = playableTracks(tracks ?? []);
  const totalSeconds = queue.reduce((total, track) => total + track.durationSeconds, 0);
  const loaded = music?.currentTrack
    ? (queue.find((track) => track.contentId === music.currentTrack?.contentId) ?? null)
    : null;
  const listIsPlaying = loaded !== null && Boolean(music?.playing);

  const playFrom = (track: MusicTrack) => {
    const index = queue.findIndex((entry) => entry.contentId === track.contentId);
    if (index >= 0) music?.playTracks(queue, index, { source });
  };
  const handlePlay = () => {
    if (loaded) music?.togglePlay();
    else music?.playTracks(queue, 0, { source });
  };
  const handleShuffle = () => {
    music?.playTracks(queue, randomTrackIndex(queue), { shuffle: true, source });
  };

  const facts = [
    tracks ? t("web.music.album.trackCount", { count: tracks.length }) : "",
    totalSeconds > 0 ? formatHoursMinutes(totalSeconds) : "",
  ].filter(Boolean);

  return (
    <div>
      <section className="page-shell relative pt-8 pb-6 sm:pt-10 sm:pb-8">
        <PageBack to={resolve(backTo)} />
        <div className="mt-10 flex items-center gap-5 sm:mt-12 sm:gap-6">
          <div
            aria-hidden="true"
            className="bg-surface text-muted-foreground flex size-24 shrink-0 items-center justify-center rounded-2xl sm:size-32"
          >
            {icon}
          </div>
          <div className="min-w-0">
            <p className="hero-eyebrow">{eyebrow}</p>
            <h1
              dir="auto"
              className="text-2xl font-semibold tracking-tight text-balance sm:text-4xl"
            >
              {title}
            </h1>
            {facts.length > 0 && (
              <p className="text-muted-foreground mt-1 text-sm">{facts.join(" · ")}</p>
            )}
          </div>
        </div>
        <div className="mt-6 flex items-center gap-2">
          <Button
            onClick={handlePlay}
            disabled={queue.length === 0}
            size="lg"
            className="gap-2 rounded-full px-7"
          >
            {listIsPlaying ? (
              <Pause className="h-4 w-4 shrink-0 fill-current" />
            ) : (
              <Play className="h-4 w-4 shrink-0 fill-current" />
            )}
            {listIsPlaying ? t("web.music.album.pause") : t("web.music.album.play")}
          </Button>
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
          {actions}
        </div>
      </section>

      <section className="page-shell pb-10">
        {loading || !tracks ? (
          <div aria-busy="true" className="grid gap-2">
            <span className="sr-only">{t("web.music.album.loadingTracks")}</span>
            {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
              <Skeleton key={i} className="h-13 rounded-lg" />
            ))}
          </div>
        ) : tracks.length === 0 ? (
          empty
        ) : (
          children({
            currentTrackId: loaded?.contentId ?? null,
            playing: listIsPlaying,
            playFrom,
          })
        )}
      </section>
    </div>
  );
}
