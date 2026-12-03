import { Heart, Play } from "lucide-react";

import ArtistCovers from "@/components/music/ArtistCovers";
import type { MusicArtist } from "@/hooks/queries/music";
import { useT } from "@/i18n";
import { joinNames } from "@/lib/collections/nameList";
import { musicAppHref } from "@/lib/music/app";
import { buildMusicArtistHref, type MusicTrack } from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";

/** The server takes at most this many seed tracks. */
const LIKED_RADIO_SEEDS = 20;

/** An artist's radio as a round tile: the artist's covers, and who else plays in it. */
export function ArtistRadioTile({
  artist,
  libraryId,
  className,
}: {
  artist: MusicArtist;
  libraryId: number;
  className?: string;
}) {
  const t = useT();
  const music = useMusicPlaybackController();
  const similar = (artist.similar_artists ?? []).map((entry) => entry.name);
  return (
    <button
      type="button"
      onClick={() =>
        music?.startRadio({
          seed: { kind: "artist", artistId: artist.person_id },
          title: artist.name,
          href: buildMusicArtistHref(artist.person_id, libraryId),
          libraryId,
        })
      }
      className={cn(
        "group/radio grid min-w-0 content-start justify-items-center gap-0.5 rounded-xl text-center",
        className,
      )}
    >
      <span className="relative block w-full transition-transform duration-(--duration-fast) group-hover/radio:scale-[1.03]">
        <ArtistCovers name={artist.name} urls={artist.poster_urls} />
        <span
          aria-hidden="true"
          className="bg-primary text-primary-foreground absolute end-[6%] bottom-[6%] flex size-10 items-center justify-center rounded-full shadow-lg"
        >
          <Play className="size-4 translate-x-px fill-current" />
        </span>
      </span>
      <span dir="auto" className="mt-2 max-w-full truncate text-sm font-semibold tracking-tight">
        {t("web.music.app.radio.artistRadio", { name: artist.name })}
      </span>
      {similar.length > 0 && (
        <span dir="auto" className="text-muted-foreground line-clamp-2 max-w-full text-xs">
          {t("web.music.app.radio.with", { artists: joinNames(similar) })}
        </span>
      )}
    </button>
  );
}

/** A genre's radio: a wide button with the genre's name. */
export function GenreRadioButton({
  genre,
  trackCount,
  libraryId,
}: {
  genre: string;
  trackCount: number;
  libraryId: number;
}) {
  const t = useT();
  const music = useMusicPlaybackController();
  return (
    <button
      type="button"
      onClick={() =>
        music?.startRadio({
          seed: { kind: "genre", genre },
          title: genre,
          href: musicAppHref("radio"),
          libraryId,
        })
      }
      aria-label={t("web.music.app.radio.genreRadio", { genre })}
      className="bg-surface hover:bg-surface-raised grid min-h-16 min-w-0 content-center gap-0.5 rounded-lg px-4 py-2 text-start transition-colors"
    >
      <span dir="auto" className="truncate text-sm font-semibold capitalize">
        {genre}
      </span>
      <span className="text-muted-foreground text-xs">
        {t("web.music.album.trackCount", { count: trackCount })}
      </span>
    </button>
  );
}

/** A radio that starts from the profile's liked songs: some of them, picked at random. */
export function LikedRadioButton({ liked }: { liked: readonly MusicTrack[] }) {
  const t = useT();
  const music = useMusicPlaybackController();
  const title = t("web.music.liked.title");
  const start = () => {
    const picked = [...liked];
    for (let i = picked.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [picked[i], picked[j]] = [picked[j]!, picked[i]!];
    }
    music?.startRadio({
      seed: {
        kind: "tracks",
        trackIds: picked.slice(0, LIKED_RADIO_SEEDS).map((track) => track.contentId),
      },
      title,
      href: "/music/liked",
    });
  };
  return (
    <button
      type="button"
      onClick={start}
      className="bg-surface hover:bg-surface-raised flex min-h-16 w-full max-w-md items-center gap-3 overflow-hidden rounded-lg pe-4 text-start transition-colors"
    >
      <span className="bg-muted flex size-16 shrink-0 items-center justify-center">
        <Heart aria-hidden="true" className="size-6 fill-current text-red-400" />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="truncate text-sm font-semibold">
          {t("web.music.app.radio.likedRadio")}
        </span>
        <span className="text-muted-foreground text-xs">
          {t("web.music.home.playlistTracks", { count: liked.length })}
        </span>
      </span>
    </button>
  );
}
