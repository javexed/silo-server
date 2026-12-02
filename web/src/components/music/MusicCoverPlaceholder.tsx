import { musicPlaceholder } from "@/lib/music/placeholder";
import { cn } from "@/lib/utils";

/**
 * The cover of a music album without art: a colour and initials taken from
 * its title. Decoration only: whatever shows it names the album beside it.
 * Fills its positioned parent, and sizes its initials to it.
 */
export default function MusicCoverPlaceholder({
  title,
  className,
}: {
  /** The album's title, or an artist's name for an artist without covers. */
  title: string;
  className?: string;
}) {
  const cover = musicPlaceholder(title);
  return (
    <div
      aria-hidden="true"
      data-music-placeholder=""
      className={cn(
        "[container-type:inline-size] absolute inset-0 flex items-end overflow-hidden",
        className,
      )}
      style={{ backgroundColor: cover.background, color: cover.foreground }}
    >
      <span className="font-display p-[9cqw] text-[34cqw] leading-none font-bold tracking-tight whitespace-nowrap">
        {cover.initials}
      </span>
    </div>
  );
}
