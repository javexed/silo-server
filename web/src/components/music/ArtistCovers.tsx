import { useState } from "react";

import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import { cn } from "@/lib/utils";

/**
 * An artist's picture: four of their album covers in a square, since a music
 * library has no artist photos. A cover that fails to load is dropped; with
 * fewer than four the first stands alone, and with none the tile is the
 * placeholder cover of the artist's name.
 */
export default function ArtistCovers({
  name,
  urls,
  className,
}: {
  name: string;
  urls: readonly string[];
  /** Sizes and shapes the tile; it is round and fills its parent by default. */
  className?: string;
}) {
  // Failed URLs, not a count: a refetch with re-signed URLs tries each again.
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const covers = urls.filter((url) => !failedUrls.has(url)).slice(0, 4);
  // Two or three covers would leave a hole in a two-by-two square.
  const shown = covers.length >= 4 ? covers : covers.slice(0, 1);
  const shape = cn(
    "bg-surface-raised aspect-square w-full overflow-hidden rounded-full",
    className,
  );
  if (shown.length === 0) {
    return (
      <div className={cn(shape, "relative")}>
        <MusicCoverPlaceholder title={name} />
      </div>
    );
  }
  return (
    <div className={cn(shape, "grid", shown.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {shown.map((url) => (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrls((failed) => new Set(failed).add(url))}
          className="bg-muted h-full w-full object-cover"
        />
      ))}
    </div>
  );
}
