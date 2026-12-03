import { useMusicHref } from "@/components/music/musicHref";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { buildMusicArtistHref } from "@/lib/music/tracks";
import { getInitials } from "@/lib/text";

/** The album artists a music search matched, each linking to their albums. */
export default function MusicArtistLinks({
  artists,
}: {
  artists: ReadonlyArray<{ id: string; name: string }>;
}) {
  const resolve = useMusicHref();
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-4">
      {artists.map((artist) => (
        <li key={artist.id}>
          <ViewTransitionLink
            to={resolve(buildMusicArtistHref(artist.id))}
            className="group/artist grid w-[110px] content-start gap-2 rounded-xl text-center"
          >
            <span
              aria-hidden="true"
              className="bg-surface-raised text-muted-foreground flex aspect-square w-full items-center justify-center rounded-full text-lg font-semibold transition-transform duration-(--duration-fast) group-hover/artist:scale-[1.03]"
            >
              {getInitials(artist.name)}
            </span>
            <span dir="auto" className="bidi-text truncate text-[0.8125rem] font-medium">
              {artist.name}
            </span>
          </ViewTransitionLink>
        </li>
      ))}
    </ul>
  );
}
