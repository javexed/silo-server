import { useState } from "react";
import { Disc3, Heart, ListPlus, Radio } from "lucide-react";
import { useNavigate } from "react-router";

import { ActionMenu, type ActionMenuItem } from "@/components/calm/ActionMenu";
import AddToPlaylistDialog from "@/components/music/AddToPlaylistDialog";
import { useMusicHref } from "@/components/music/musicHref";
import { useLikedTrackIds, useToggleTrackLike } from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";
import { buildItemHref } from "@/lib/mediaNavigation";
import type { MusicTrack } from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";

/** The heart on a track: whether the profile likes it, and the button that changes that. */
export function TrackLikeButton({ track, className }: { track: MusicTrack; className?: string }) {
  const t = useT();
  const liked = useLikedTrackIds().has(track.contentId);
  const { mutate } = useToggleTrackLike();
  return (
    <button
      type="button"
      onClick={() => mutate({ track, liked: !liked })}
      aria-pressed={liked}
      aria-label={t("web.music.track.like", { title: track.title })}
      title={liked ? t("web.music.track.unlikeTitle") : t("web.music.track.likeTitle")}
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors max-lg:size-11",
        liked ? "text-red-400" : "text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      <Heart aria-hidden className={cn("size-4", liked && "fill-current")} />
    </button>
  );
}

/**
 * A track's ⋯ menu: Add to playlist, Go to album, then whatever the list it
 * is in adds (a playlist's Remove).
 */
export function TrackMenu({
  track,
  albumLink = true,
  onNavigate,
  extra = [],
  triggerClassName,
}: {
  track: MusicTrack;
  /** Offer Go to album; off on the album's own page. */
  albumLink?: boolean;
  /** Runs before Go to album navigates, to close a view that covers the page. */
  onNavigate?: () => void;
  extra?: ActionMenuItem[];
  triggerClassName?: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const music = useMusicPlaybackController();
  const resolve = useMusicHref();
  const items: ActionMenuItem[] = [
    {
      key: "add-to-playlist",
      label: t("web.music.playlist.addTo"),
      icon: ListPlus,
      onSelect: () => setAdding(true),
    },
  ];
  items.push({
    key: "radio",
    label: t("web.music.radio.start"),
    icon: Radio,
    onSelect: () => {
      onNavigate?.();
      music?.startRadio({
        seed: { kind: "track", trackId: track.contentId },
        title: track.title,
        href: buildItemHref({ contentId: track.albumId, libraryId: track.libraryId }),
        track,
        libraryId: track.libraryId,
      });
    },
  });
  // A loose track has no album to go to.
  if (albumLink && !track.loose) {
    items.push({
      key: "album",
      label: t("web.music.track.goToAlbum"),
      icon: Disc3,
      onSelect: () => {
        onNavigate?.();
        void navigate(
          resolve(buildItemHref({ contentId: track.albumId, libraryId: track.libraryId })),
        );
      },
    });
  }
  items.push(...extra);
  return (
    <>
      <ActionMenu
        label={t("web.music.track.moreFor", { title: track.title })}
        items={items}
        triggerClassName={triggerClassName}
      />
      {adding && (
        <AddToPlaylistDialog
          open
          onOpenChange={setAdding}
          addition={{ trackIds: [track.contentId] }}
          subject={track.title}
        />
      )}
    </>
  );
}
