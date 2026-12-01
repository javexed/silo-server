import { useId, useState, type FormEvent } from "react";
import { ListMusic, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  useAddToPlaylist,
  useOwnPlaylists,
  type PlaylistAddition,
} from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";

interface AddToPlaylistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The tracks, or the album, to add. */
  addition: PlaylistAddition;
  /** What is being added, named for screen readers: a track's or an album's title. */
  subject: string;
}

/**
 * Add to playlist: each of the profile's own playlists, and a field that
 * makes a new one. Picking either adds and closes; a track already on the
 * playlist stays where it is.
 */
export default function AddToPlaylistDialog({
  open,
  onOpenChange,
  addition,
  subject,
}: AddToPlaylistDialogProps) {
  const t = useT();
  const nameId = useId();
  const playlists = useOwnPlaylists();
  const add = useAddToPlaylist();
  const [name, setName] = useState("");

  function addTo(playlist: { id: string; name: string } | { name: string }) {
    add.mutate(
      { playlist, addition },
      {
        onSuccess: (result) => {
          toast.success(
            result.added > 0
              ? t("web.music.playlist.added", { count: result.added, name: result.name })
              : t("web.music.playlist.alreadyIn", { name: result.name }),
          );
          setName("");
          onOpenChange(false);
        },
      },
    );
  }

  function createAndAdd(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed) addTo({ name: trimmed });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("web.music.playlist.addTo")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("web.music.playlist.addToDescription", { title: subject })}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={createAndAdd} className="flex items-center gap-2">
          <label htmlFor={nameId} className="sr-only">
            {t("web.music.playlist.newLabel")}
          </label>
          <Input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("web.music.playlist.newLabel")}
            maxLength={200}
            autoComplete="off"
            className="min-w-0 flex-1"
          />
          <Button type="submit" disabled={!name.trim() || add.isPending} className="gap-1.5">
            <Plus aria-hidden className="size-4" />
            {t("web.music.playlist.create")}
          </Button>
        </form>

        {playlists.isLoading ? (
          <p className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-sm">
            <Loader2 aria-hidden className="size-4 animate-spin" />
            {t("web.music.playlist.loading")}
          </p>
        ) : playlists.isError && !playlists.data ? (
          <div role="alert" className="grid justify-items-center gap-3 py-4 text-center">
            <p className="text-sm font-semibold">{t("web.music.playlist.loadFailed")}</p>
            <Button variant="outline" size="sm" onClick={() => void playlists.refetch()}>
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : playlists.data?.length ? (
          <ul className="-mx-2 grid max-h-[min(50vh,22rem)] gap-0.5 overflow-y-auto">
            {playlists.data.map((playlist) => (
              <li key={playlist.id}>
                <button
                  type="button"
                  disabled={add.isPending}
                  onClick={() => addTo({ id: playlist.id, name: playlist.name })}
                  className="hover:bg-muted/60 flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-start transition-colors disabled:opacity-60"
                >
                  <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
                    <ListMusic aria-hidden className="size-4" />
                  </span>
                  <span className="grid min-w-0">
                    <span dir="auto" className="truncate text-sm font-medium">
                      {playlist.name}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {t("web.music.album.trackCount", { count: playlist.item_count ?? 0 })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground py-4 text-center text-sm">
            {t("web.music.playlist.none")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
