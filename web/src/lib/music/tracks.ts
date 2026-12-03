import type { EpisodeListItem, ItemDetail } from "@/api/types";
import type { components } from "@/api/v2/schema";

/** One playable track of a music album, with what the player shows for it. */
export interface MusicTrack {
  /** The track's own content id (an episode of the album). */
  contentId: string;
  /** The file the track plays; 0 when the viewer can play none of its files. */
  fileId: number;
  title: string;
  /** The track's artist, or the album artist when the file names none. */
  artist?: string;
  albumId: string;
  albumTitle: string;
  libraryId?: number;
  disc: number;
  number: number;
  /** The file's length; 0 until a scan has read it. */
  durationSeconds: number;
  posterUrl?: string;
  posterThumbhash?: string;
  /**
   * The track was filed without an album. `albumId` and `albumTitle` then name
   * the item that holds its folder's loose tracks, which is no album to show.
   */
  loose?: boolean;
  /** Added to the queue by autoplay, not chosen by the listener. */
  autoplay?: boolean;
}

/** The album a track is shown with; none for a loose track. */
export function trackAlbumTitle(track: MusicTrack): string {
  return track.loose ? "" : track.albumTitle;
}

/**
 * What a track's placeholder cover is drawn from when its album has no art:
 * the album's title, or for a loose track its artist, so that an artist's
 * singles look alike and not like every other artist's.
 */
export function trackCoverTitle(track: MusicTrack): string {
  return track.loose ? (track.artist ?? track.title) : track.albumTitle;
}

/** The tracks of one disc, in track order. */
export interface MusicDisc {
  number: number;
  tracks: EpisodeListItem[];
}

export interface MusicAlbumArtist {
  name: string;
  /** Empty when the credit has no person behind it. */
  personId: string;
}

/** The artist an album is credited to: its `AlbumArtist` crew credit. */
export function albumArtistOf(album: Pick<ItemDetail, "crew">): MusicAlbumArtist | null {
  const credit = album.crew.find((member) => member.job === "AlbumArtist");
  return credit ? { name: credit.name, personId: credit.person_id } : null;
}

/** The file a track plays: its first readable one. */
function playableFile(track: EpisodeListItem) {
  return track.files.find((file) => !file.unreadable);
}

export function isPlayableTrack(track: EpisodeListItem): boolean {
  return playableFile(track) !== undefined;
}

/** A track's length in seconds, or 0 when no scan has read it. */
export function trackDurationSeconds(track: EpisodeListItem): number {
  return (playableFile(track) ?? track.files[0])?.duration_seconds ?? 0;
}

/**
 * The album's playable tracks in disc and track order, as the player queues
 * them. A track without a readable file is left out.
 */
export function albumQueue(
  album: Pick<ItemDetail, "content_id" | "title" | "crew" | "poster_url" | "poster_thumbhash">,
  discs: readonly MusicDisc[],
  libraryId?: number,
): MusicTrack[] {
  const albumArtist = albumArtistOf(album)?.name;
  const queue: MusicTrack[] = [];
  for (const disc of discs) {
    for (const track of disc.tracks) {
      const file = playableFile(track);
      if (!file) continue;
      queue.push({
        contentId: track.content_id,
        fileId: file.file_id,
        title: track.title,
        artist: track.artist ?? albumArtist,
        albumId: album.content_id,
        albumTitle: album.title,
        libraryId,
        disc: disc.number,
        number: track.episode_number,
        durationSeconds: file.duration_seconds ?? 0,
        posterUrl: album.poster_url || undefined,
        posterThumbhash: album.poster_thumbhash || undefined,
      });
    }
  }
  return queue;
}

/** The page of an album artist: their albums in one music library. */
export function buildMusicArtistHref(personId: string, libraryId?: number): string {
  const base = `/music/artists/${encodeURIComponent(personId)}`;
  return libraryId ? `${base}?libraryId=${libraryId}` : base;
}

/** A track as listMusicTracks and listCollectionTracks answer it. */
export function musicTrackFromV2(track: components["schemas"]["MusicTrack"]): MusicTrack {
  return {
    contentId: track.track_id,
    fileId: Number(track.file_id ?? 0),
    title: track.title,
    artist: track.artist || undefined,
    albumId: track.album_id,
    albumTitle: track.album_title,
    libraryId: track.library_id ? Number(track.library_id) : undefined,
    disc: track.disc_number,
    number: track.track_number,
    durationSeconds: track.duration_seconds ?? 0,
    posterUrl: track.poster_url || undefined,
    posterThumbhash: track.poster_thumbhash || undefined,
    loose: track.loose || undefined,
  };
}

/** The tracks of a list the player can queue: those with a file to play. */
export function playableTracks(tracks: readonly MusicTrack[]): MusicTrack[] {
  return tracks.filter((track) => track.fileId > 0);
}

/** A track of `queue` picked at random, for a shuffle to start on. */
export function randomTrackIndex(queue: readonly MusicTrack[]): number {
  return Math.floor(Math.random() * queue.length);
}
