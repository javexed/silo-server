import MediaCardArtwork from "@/components/MediaCardArtwork";
import { useMusicHref } from "@/components/music/musicHref";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { buildMusicAlbumHref, type MusicAlbum } from "@/lib/music/albums";
import { cn } from "@/lib/utils";

/** An album as a card: its cover, its title and one line under it. */
export default function MusicAlbumCard({
  album,
  libraryId,
  subtitle,
  className,
}: {
  album: MusicAlbum;
  libraryId?: number;
  /** The line under the title; the album artist when not given. */
  subtitle?: string;
  className?: string;
}) {
  const resolve = useMusicHref();
  const line = subtitle ?? album.artist;
  return (
    <ViewTransitionLink
      to={resolve(buildMusicAlbumHref(album.album_id, libraryId))}
      className={cn("group/album grid min-w-0 content-start gap-0.5 rounded-lg", className)}
    >
      <span className="overflow-hidden rounded-lg transition-transform duration-(--duration-fast) group-hover/album:scale-[1.02]">
        <MediaCardArtwork
          src={album.poster_url}
          alt=""
          mediaType="music_album"
          thumbhash={album.poster_thumbhash}
          placeholderTitle={album.title}
          square
          scrim="none"
        />
      </span>
      <span dir="auto" className="mt-2 truncate text-sm font-semibold tracking-tight">
        {album.title}
      </span>
      {line && (
        <span dir="auto" className="text-muted-foreground truncate text-xs">
          {line}
        </span>
      )}
    </ViewTransitionLink>
  );
}
