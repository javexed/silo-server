import type { ReactNode } from "react";

import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import { trackCoverTitle, type MusicTrack } from "@/lib/music/tracks";
import { formatTime } from "@/player/utils/formatTime";

/** A cover: the picture, or the placeholder drawn from the title. */
export function TvArt({ url, title }: { url?: string; title: string }) {
  return url ? <img src={url} alt="" loading="lazy" /> : <MusicCoverPlaceholder title={title} />;
}

/** A tile of a browse screen: a cover, a title and a line under it; OK does what `onSelect` says. */
export function TvTile({
  title,
  subtitle,
  art,
  round = false,
  onSelect,
  isDefault = false,
}: {
  title: string;
  subtitle?: string;
  art: ReactNode;
  /** An artist's tile is round and centred. */
  round?: boolean;
  onSelect: () => void;
  /** The control a screen starts on. */
  isDefault?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="tv-tile"
      data-centered={round || undefined}
      data-tv-default={isDefault ? "" : undefined}
    >
      <span className="tv-tile-art" data-round={round || undefined}>
        {art}
      </span>
      <span dir="auto" className="tv-tile-title tv-truncate">
        {title}
      </span>
      {subtitle && (
        <span dir="auto" className="tv-muted tv-truncate">
          {subtitle}
        </span>
      )}
    </button>
  );
}

/** A track as a row: OK plays it. */
export function TvTrackRow({
  track,
  current = false,
  number,
  onSelect,
  isDefault = false,
}: {
  track: MusicTrack;
  current?: boolean;
  /** Shown in place of the cover, as on an album's own screen. */
  number?: string;
  onSelect: () => void;
  isDefault?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={track.fileId <= 0}
      aria-current={current ? "true" : undefined}
      className="tv-track"
      data-tv-default={isDefault ? "" : undefined}
    >
      {number !== undefined ? (
        <span className="tv-muted" style={{ textAlign: "end" }}>
          {number}
        </span>
      ) : (
        <span className="tv-track-cover">
          <TvArt url={track.posterUrl} title={trackCoverTitle(track)} />
        </span>
      )}
      <span style={{ display: "grid", minWidth: 0 }}>
        <span dir="auto" className="tv-truncate" style={{ fontWeight: 600 }}>
          {track.title}
        </span>
        {track.artist && (
          <span dir="auto" className="tv-muted tv-truncate">
            {track.artist}
          </span>
        )}
      </span>
      <span dir="ltr" className="tv-muted">
        {track.durationSeconds > 0 ? formatTime(track.durationSeconds) : ""}
      </span>
    </button>
  );
}
