import { useState, type FormEvent } from "react";
import { ListMusic, ListX, Pencil } from "lucide-react";
import { useParams } from "react-router";

import { ActionMenu } from "@/components/calm/ActionMenu";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import MusicTrackList from "@/components/music/MusicTrackList";
import MusicTrackListPage from "@/components/music/MusicTrackListPage";
import PageUnavailable from "@/components/PageUnavailable";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useCollections } from "@/hooks/queries/collections";
import {
  buildPlaylistHref,
  isPlaylist,
  usePlaylistTracks,
  useRemovePlaylistTrack,
  useRenamePlaylist,
  useReorderPlaylistTracks,
} from "@/hooks/queries/musicTracks";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";

/**
 * A playlist: its tracks in the order its creator set, played as a queue.
 * The creator reorders them by their grips and removes them from each
 * track's menu; another profile it is shared with plays it.
 */
export default function MusicPlaylist() {
  const { id } = useParams<{ id: string }>();
  const t = useT();
  const { profile } = useCurrentProfile();
  const collections = useCollections();
  const playlist = collections.data?.find(
    (collection) => collection.id === id && isPlaylist(collection),
  );
  const tracks = usePlaylistTracks(playlist?.id);
  const remove = useRemovePlaylistTrack(id ?? "");
  const reorder = useReorderPlaylistTracks(id ?? "");
  const [renaming, setRenaming] = useState(false);
  useDocumentTitle(playlist?.name ?? t("web.music.playlist.kind"));

  if (collections.isLoading) {
    return (
      <div className="page-shell pt-8 sm:pt-10" aria-busy="true">
        <span className="sr-only">{t("web.music.playlist.loading")}</span>
        <div className="mt-10 flex items-center gap-5 sm:mt-12">
          <Skeleton className="size-24 rounded-2xl sm:size-32" />
          <Skeleton className="h-9 w-56 rounded" />
        </div>
      </div>
    );
  }
  if (!playlist) {
    return collections.isError ? (
      <PageUnavailable
        title={t("web.music.playlist.loadFailedTitle")}
        description={loadErrorDescription(collections.error)}
        onRetry={() => void collections.refetch()}
        retrying={collections.isFetching}
      />
    ) : (
      <PageUnavailable
        title={t("web.music.playlist.notFoundTitle")}
        description={t("web.music.playlist.notFoundBody")}
      />
    );
  }
  if (tracks.isError && !tracks.data) {
    return (
      <PageUnavailable
        title={t("web.music.playlist.tracksLoadFailed")}
        description={loadErrorDescription(tracks.error)}
        onRetry={() => void tracks.refetch()}
        retrying={tracks.isFetching}
      />
    );
  }

  const own = playlist.creator_profile_id === profile?.id;
  return (
    <>
      <MusicTrackListPage
        backTo="/collections"
        eyebrow={t("web.music.playlist.kind")}
        title={playlist.name}
        icon={<ListMusic className="size-10 sm:size-12" />}
        tracks={tracks.data}
        loading={tracks.isLoading}
        source={{ kind: "playlist", title: playlist.name, href: buildPlaylistHref(playlist.id) }}
        actions={
          own ? (
            <ActionMenu
              label={t("web.music.track.moreFor", { title: playlist.name })}
              items={[
                {
                  key: "rename",
                  label: t("web.music.playlist.rename"),
                  icon: Pencil,
                  onSelect: () => setRenaming(true),
                },
              ]}
            />
          ) : undefined
        }
        empty={
          <p className="text-muted-foreground py-10 text-center text-sm">
            {t("web.music.playlist.empty")}
          </p>
        }
      >
        {({ currentTrackId, playing, playFrom }) => (
          <MusicTrackList
            tracks={tracks.data ?? []}
            label={playlist.name}
            currentTrackId={currentTrackId}
            playing={playing}
            onPlay={playFrom}
            onReorder={own ? reorder.mutate : undefined}
            rowMenu={
              own
                ? (track) => [
                    {
                      key: "remove",
                      label: t("web.music.playlist.remove"),
                      icon: ListX,
                      group: true,
                      onSelect: () => remove.mutate(track.contentId),
                    },
                  ]
                : undefined
            }
          />
        )}
      </MusicTrackListPage>
      {renaming && (
        <RenamePlaylistDialog
          id={playlist.id}
          name={playlist.name}
          onClose={() => setRenaming(false)}
        />
      )}
    </>
  );
}

function RenamePlaylistDialog({
  id,
  name,
  onClose,
}: {
  id: string;
  name: string;
  onClose: () => void;
}) {
  const t = useT();
  const rename = useRenamePlaylist(id);
  const [value, setValue] = useState(name);
  const trimmed = value.trim();

  function save(event: FormEvent) {
    event.preventDefault();
    if (!trimmed || trimmed === name) return onClose();
    rename.mutate(trimmed, { onSuccess: onClose });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-4 sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t("web.music.playlist.renameTitle")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-4">
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-label={t("web.music.playlist.nameLabel")}
            maxLength={200}
            autoComplete="off"
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!trimmed || rename.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
