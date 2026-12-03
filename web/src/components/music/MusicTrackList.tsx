import { useMemo, useRef, type KeyboardEventHandler } from "react";
import {
  DndContext,
  closestCenter,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Volume2 } from "lucide-react";

import type { ActionMenuItem } from "@/components/calm/ActionMenu";
import MusicCoverPlaceholder from "@/components/music/MusicCoverPlaceholder";
import { TrackLikeButton, TrackMenu } from "@/components/music/TrackActions";
import { useGripDragSensors, useMotionSafeSortable } from "@/hooks/useSortableList";
import { useT } from "@/i18n";
import { trackAlbumTitle, trackCoverTitle, type MusicTrack } from "@/lib/music/tracks";
import { cn } from "@/lib/utils";
import { formatTime } from "@/player/utils/formatTime";

interface MusicTrackListProps {
  tracks: readonly MusicTrack[];
  /** Names the list, e.g. the playlist's name. */
  label: string;
  /** The track loaded in the player, when it is one of these. */
  currentTrackId?: string | null;
  playing?: boolean;
  onPlay: (track: MusicTrack) => void;
  /** Items the list adds to each track's ⋯ menu. */
  rowMenu?: (track: MusicTrack) => ActionMenuItem[];
  /** Set to let the tracks be dragged into a new order, by id. */
  onReorder?: (orderedIds: string[]) => void;
}

/**
 * Tracks from any albums as rows: cover, title and artist, album, length, a
 * heart and a ⋯ menu. A row plays its track; one with no file to play is
 * dimmed and does nothing.
 */
export default function MusicTrackList({
  tracks,
  label,
  currentTrackId,
  playing = false,
  onPlay,
  rowMenu,
  onReorder,
}: MusicTrackListProps) {
  const t = useT();
  const sensors = useGripDragSensors();
  const lastOver = useRef<UniqueIdentifier | null>(null);
  const announcements = useMemo<Announcements>(() => {
    const titleOf = (id: UniqueIdentifier) =>
      tracks.find((track) => track.contentId === id)?.title ??
      t("web.collections.dnd.unknownTitle");
    const positionOf = (id: UniqueIdentifier) =>
      t("web.collections.dnd.position", {
        position: tracks.findIndex((track) => track.contentId === id) + 1,
        total: tracks.length,
      });
    return {
      onDragStart: ({ active }) => {
        lastOver.current = active.id;
        return t("web.collections.dnd.pickedUp", {
          name: titleOf(active.id),
          place: positionOf(active.id),
        });
      },
      onDragOver: ({ active, over }) => {
        if (!over || over.id === lastOver.current) return undefined;
        lastOver.current = over.id;
        return t("web.collections.dnd.nowAt", {
          title: titleOf(active.id),
          place: positionOf(over.id),
        });
      },
      onDragEnd: ({ active, over }) =>
        over
          ? t("web.collections.dnd.moved", {
              title: titleOf(active.id),
              place: positionOf(over.id),
            })
          : t("web.collections.dnd.dropped", { title: titleOf(active.id) }),
      onDragCancel: ({ active }) => t("web.collections.dnd.canceled", { name: titleOf(active.id) }),
    };
  }, [tracks, t]);

  const rows = (
    <ol aria-label={label} className="grid gap-0.5">
      {tracks.map((track) => (
        <TrackRow
          key={track.contentId}
          track={track}
          current={track.contentId === currentTrackId}
          playing={playing}
          sortable={!!onReorder}
          onPlay={() => onPlay(track)}
          menu={rowMenu?.(track)}
        />
      ))}
    </ol>
  );
  if (!onReorder) return rows;

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = tracks.map((track) => track.contentId);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onReorder?.(arrayMove(ids, from, to));
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t("web.common.sortable.instructions") },
      }}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={tracks.map((track) => track.contentId)}
        strategy={verticalListSortingStrategy}
      >
        {rows}
      </SortableContext>
    </DndContext>
  );
}

function TrackRow({
  track,
  current,
  playing,
  sortable,
  onPlay,
  menu,
}: {
  track: MusicTrack;
  current: boolean;
  playing: boolean;
  sortable: boolean;
  onPlay: () => void;
  menu?: ActionMenuItem[];
}) {
  const t = useT();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useMotionSafeSortable({ id: track.contentId, disabled: !sortable });
  const playable = track.fileId > 0;
  return (
    <li
      ref={setNodeRef}
      data-track-id={track.contentId}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
      }}
      className={cn(
        "flex items-center rounded-lg transition-colors",
        current ? "bg-primary/15 hover:bg-primary/20" : "hover:bg-muted/50",
      )}
    >
      {sortable && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={t("web.music.playlist.dragHandle", { title: track.title })}
          className="text-muted-foreground hover:text-foreground flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-md max-lg:size-11"
          {...attributes}
          {...listeners}
          onKeyDown={listeners?.onKeyDown as KeyboardEventHandler}
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
      )}
      <button
        type="button"
        onClick={onPlay}
        disabled={!playable}
        aria-current={current ? "true" : undefined}
        title={playable ? undefined : t("web.music.album.trackUnavailable")}
        className={cn(
          "grid min-w-0 flex-1 grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg py-1.5 text-start disabled:cursor-not-allowed disabled:opacity-50 md:grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(0,1fr)_auto]",
          sortable ? "ps-0 pe-2" : "px-2",
        )}
      >
        <span className="bg-muted relative size-10 overflow-hidden rounded-md">
          {track.posterUrl ? (
            <img
              src={track.posterUrl}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : (
            <MusicCoverPlaceholder title={trackCoverTitle(track)} />
          )}
          {current && playing && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/55">
              <Volume2 aria-hidden className="text-primary size-4" />
            </span>
          )}
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span
            dir="auto"
            className={cn("truncate text-sm font-medium", current && "text-primary")}
          >
            {track.title}
          </span>
          {track.artist && (
            <span dir="auto" className="text-muted-foreground truncate text-xs">
              {track.artist}
            </span>
          )}
        </span>
        <span dir="auto" className="text-muted-foreground truncate text-xs max-md:hidden">
          {trackAlbumTitle(track)}
        </span>
        <span dir="ltr" className="text-muted-foreground text-xs tabular-nums">
          {track.durationSeconds > 0 ? formatTime(track.durationSeconds) : ""}
        </span>
      </button>
      <TrackLikeButton track={track} />
      <TrackMenu track={track} extra={menu} />
    </li>
  );
}
