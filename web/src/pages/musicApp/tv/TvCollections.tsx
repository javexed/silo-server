import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, Heart, ListMusic, Play, Radio, Shuffle } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";

import { loadErrorDescription } from "@/components/loadErrorDescription";
import { parseOptionalLibraryId } from "@/components/sidebarItemNavigation";
import { useCatalogItemDetail } from "@/hooks/queries/catalogRead";
import { useMusicAlbumDiscs, useMusicArtist } from "@/hooks/queries/music";
import { fetchMusicArtistTracks, useMusicArtistAlbums } from "@/hooks/queries/musicAlbums";
import { useLikedTracks, useOwnPlaylists, usePlaylistTracks } from "@/hooks/queries/musicTracks";
import { numberText, useT } from "@/i18n";
import { MUSIC_TV_PATH, musicTvHref } from "@/lib/music/app";
import { buildMusicAlbumHref } from "@/lib/music/albums";
import {
  albumArtistOf,
  albumQueue,
  buildMusicArtistHref,
  playableTracks,
  randomTrackIndex,
  type MusicTrack,
} from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import type { MusicRadioStart } from "@/pages/music/player/musicPlaybackContext";
import type { MusicQueueSource } from "@/pages/music/player/musicQueue";
import { TvArt, TvTile, TvTrackRow } from "./TvParts";

/** The frame of a screen that is one thing to play: its art and name, Play and Shuffle, then its rows. */
function TvCollection({
  eyebrow,
  title,
  subtitle,
  art,
  tracks,
  source,
  radio,
  numbered = false,
  loading,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  art: ReactNode;
  /** The tracks Play and Shuffle queue; undefined until they are read. */
  tracks: readonly MusicTrack[] | undefined;
  source?: MusicQueueSource;
  /** What Radio starts from, where the screen offers one. */
  radio?: MusicRadioStart;
  /** Rows show track numbers, as an album's do, and not covers. */
  numbered?: boolean;
  loading: boolean;
  /** Under the buttons, in place of the rows. */
  children?: ReactNode;
}) {
  const t = useT();
  const navigate = useNavigate();
  const music = useMusicPlaybackController();
  const queue = playableTracks(tracks ?? []);
  const currentId = music?.currentTrack?.contentId;
  const play = (index: number, shuffle = false) => {
    if (queue.length === 0) return;
    music?.playTracks(queue, index, { shuffle, source });
    void navigate(MUSIC_TV_PATH);
  };
  return (
    <>
      <div className="tv-hero">
        <button
          type="button"
          className="tv-button tv-button-round"
          aria-label={t("web.shell.pageBack.goBack")}
          onClick={() => void navigate(-1)}
          style={{ alignSelf: "flex-start" }}
        >
          <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
        </button>
        <div className="tv-hero-art">
          <span className="tv-tile-art">{art}</span>
        </div>
        <div style={{ display: "grid", gap: "0.6em", minWidth: 0 }}>
          <p className="tv-eyebrow">{eyebrow}</p>
          <h1 dir="auto" className="tv-heading">
            {title}
          </h1>
          {subtitle && (
            <p dir="auto" className="tv-muted">
              {subtitle}
            </p>
          )}
          <div className="tv-row" style={{ marginTop: "0.6em" }}>
            <button
              type="button"
              className="tv-button"
              disabled={queue.length === 0}
              onClick={() => play(0)}
              data-tv-default=""
            >
              <Play aria-hidden="true" fill="currentColor" />
              {t("web.music.album.play")}
            </button>
            <button
              type="button"
              className="tv-button"
              disabled={queue.length === 0}
              onClick={() => play(randomTrackIndex(queue), true)}
            >
              <Shuffle aria-hidden="true" />
              {t("web.music.album.shuffle")}
            </button>
            {radio && (
              <button
                type="button"
                className="tv-button"
                onClick={() => {
                  music?.startRadio(radio);
                  void navigate(MUSIC_TV_PATH);
                }}
              >
                <Radio aria-hidden="true" />
                {t("web.music.radio.start")}
              </button>
            )}
          </div>
        </div>
      </div>
      {loading ? (
        <p className="tv-muted" role="status">
          {t("web.music.album.loadingTracks")}
        </p>
      ) : (
        (children ?? (
          <ol style={{ listStyle: "none", display: "grid", gap: "0.3em" }}>
            {(tracks ?? []).map((track) => (
              <li key={track.contentId}>
                <TvTrackRow
                  track={track}
                  number={numbered ? numberText(track.number) : undefined}
                  current={track.contentId === currentId}
                  onSelect={() =>
                    play(queue.findIndex((entry) => entry.contentId === track.contentId))
                  }
                />
              </li>
            ))}
          </ol>
        ))
      )}
    </>
  );
}

function useLibraryIdParam(): number | undefined {
  const [searchParams] = useSearchParams();
  return parseOptionalLibraryId(searchParams.get("libraryId"));
}

/** An album on the television: Play, Shuffle, Radio and its tracks. */
export function TvAlbum() {
  const t = useT();
  const { id = "" } = useParams<{ id: string }>();
  const libraryId = useLibraryIdParam();
  const { data: item } = useCatalogItemDetail(id, libraryId);
  const { discs, isLoading } = useMusicAlbumDiscs(id, libraryId);
  const tracks = useMemo(
    () => (item && discs ? albumQueue(item, discs, libraryId) : undefined),
    [discs, item, libraryId],
  );
  const title = item?.title ?? "";
  const href = buildMusicAlbumHref(id, libraryId);
  return (
    <TvCollection
      eyebrow={t("web.music.itemType.album")}
      title={title}
      subtitle={[
        item ? albumArtistOf(item)?.name : "",
        item && item.year > 0 ? numberText(item.year) : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      art={<TvArt url={item?.poster_url || undefined} title={title} />}
      tracks={tracks}
      source={{ kind: "album", title, href }}
      radio={{ seed: { kind: "album", albumId: id }, title, href, libraryId }}
      numbered
      loading={isLoading || !item}
    />
  );
}

/** An artist on the television: play everything, shuffle, a radio, and the albums. */
export function TvArtist() {
  const t = useT();
  const navigate = useNavigate();
  const music = useMusicPlaybackController();
  const { id = "" } = useParams<{ id: string }>();
  const libraryId = useLibraryIdParam();
  const artist = useMusicArtist(id);
  const albums = useMusicArtistAlbums(id, libraryId);
  const [queueing, setQueueing] = useState(false);
  const name = artist.data?.name ?? "";
  const href = buildMusicArtistHref(id, libraryId);
  const own = (albums.data ?? []).filter((album) => !album.appears_on);

  const playAll = async (shuffle: boolean) => {
    setQueueing(true);
    try {
      const queue = playableTracks(await fetchMusicArtistTracks(id, libraryId));
      if (queue.length > 0) {
        music?.playTracks(queue, shuffle ? randomTrackIndex(queue) : 0, {
          shuffle,
          source: { kind: "artist", title: name, href },
        });
        void navigate(MUSIC_TV_PATH);
      }
    } catch (error) {
      toast.error(t("web.music.artist.playFailed"), { description: loadErrorDescription(error) });
    } finally {
      setQueueing(false);
    }
  };

  return (
    <>
      <div className="tv-hero">
        <button
          type="button"
          className="tv-button tv-button-round"
          aria-label={t("web.shell.pageBack.goBack")}
          onClick={() => void navigate(-1)}
          style={{ alignSelf: "flex-start" }}
        >
          <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
        </button>
        <div style={{ display: "grid", gap: "0.6em", minWidth: 0 }}>
          <p className="tv-eyebrow">{t("web.music.artist.eyebrow")}</p>
          <h1 dir="auto" className="tv-heading">
            {name}
          </h1>
          <div className="tv-row" style={{ marginTop: "0.6em" }}>
            <button
              type="button"
              className="tv-button"
              disabled={queueing}
              onClick={() => void playAll(false)}
              data-tv-default=""
            >
              <Play aria-hidden="true" fill="currentColor" />
              {t("web.music.album.play")}
            </button>
            <button
              type="button"
              className="tv-button"
              disabled={queueing}
              onClick={() => void playAll(true)}
            >
              <Shuffle aria-hidden="true" />
              {t("web.music.artist.shuffleAll")}
            </button>
            <button
              type="button"
              className="tv-button"
              onClick={() => {
                music?.startRadio({
                  seed: { kind: "artist", artistId: id },
                  title: name,
                  href,
                  libraryId,
                });
                void navigate(MUSIC_TV_PATH);
              }}
            >
              <Radio aria-hidden="true" />
              {t("web.music.radio.start")}
            </button>
          </div>
        </div>
      </div>
      <ul className="tv-grid" style={{ listStyle: "none" }}>
        {own.map((album) => (
          <li key={album.album_id}>
            <TvTile
              title={album.title}
              subtitle={album.year ? numberText(album.year) : undefined}
              art={<TvArt url={album.poster_url} title={album.title} />}
              onSelect={() =>
                void navigate(
                  `${musicTvHref(`albums/${encodeURIComponent(album.album_id)}`)}${libraryId ? `?libraryId=${libraryId}` : ""}`,
                )
              }
            />
          </li>
        ))}
      </ul>
    </>
  );
}

/** A playlist on the television. */
export function TvPlaylist() {
  const t = useT();
  const { id = "" } = useParams<{ id: string }>();
  const tracks = usePlaylistTracks(id);
  const playlist = useOwnPlaylists().data?.find((entry) => entry.id === id);
  const title = playlist?.name ?? t("web.music.playlist.kind");
  return (
    <TvCollection
      eyebrow={t("web.music.playlist.kind")}
      title={title}
      subtitle={
        tracks.data ? t("web.music.album.trackCount", { count: tracks.data.length }) : undefined
      }
      art={
        playlist?.poster_url ? (
          <TvArt url={playlist.poster_url} title={title} />
        ) : (
          <ListMusic aria-hidden="true" />
        )
      }
      tracks={tracks.data}
      source={{ kind: "playlist", title, href: `/music/playlists/${encodeURIComponent(id)}` }}
      loading={tracks.isLoading}
    />
  );
}

/** Liked songs on the television. */
export function TvLiked() {
  const t = useT();
  const liked = useLikedTracks();
  const title = t("web.music.liked.title");
  return (
    <TvCollection
      eyebrow={t("web.music.playlist.kind")}
      title={title}
      subtitle={
        liked.data ? t("web.music.album.trackCount", { count: liked.data.length }) : undefined
      }
      art={<Heart aria-hidden="true" fill="currentColor" className="text-red-400" />}
      tracks={liked.data}
      source={{ kind: "liked", title, href: "/music/liked" }}
      loading={liked.isLoading}
    />
  );
}
