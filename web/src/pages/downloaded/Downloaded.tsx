import { useEffect, useState } from "react";
import { Link } from "react-router";
import { CloudOff, Download, Film, Loader2, Play, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { codeNumber, useT } from "@/i18n";
import { formatFileSize } from "@/lib/mediaFormat";
import { useOnline } from "@/hooks/useOnline";
import { deleteOfflineDownload, startOfflineDownload } from "@/lib/offlineVideo/engine";
import { readFile, type OfflineEntry } from "@/lib/offlineVideo/store";
import { useOfflineEntries } from "@/lib/offlineVideo/useOfflineEntries";
import type { DownloadQuality } from "@/hooks/queries/downloads";

function usePoster(entry: OfflineEntry): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!entry.poster) return;
    let created: string | null = null;
    let current = true;
    void readFile(entry.id, "poster").then((file) => {
      if (!current || !file) return;
      created = URL.createObjectURL(file);
      setUrl(created);
    });
    return () => {
      current = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [entry.id, entry.poster]);
  return url;
}

/** Free space for downloads here, and whether the browser promised to keep them. */
function useRoom(version: unknown) {
  const [room, setRoom] = useState<{ free?: number; kept?: boolean }>({});
  useEffect(() => {
    let current = true;
    void (async () => {
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
      const kept = await navigator.storage?.persisted?.().catch(() => undefined);
      if (!current) return;
      setRoom({
        free:
          estimate?.quota !== undefined && estimate.usage !== undefined
            ? Math.max(0, estimate.quota - estimate.usage)
            : undefined,
        kept,
      });
    })();
    return () => {
      current = false;
    };
  }, [version]);
  return room;
}

function EntryRow({ entry, online }: { entry: OfflineEntry; online: boolean }) {
  const t = useT();
  const poster = usePoster(entry);
  const [busy, setBusy] = useState(false);
  const episode =
    entry.seasonNumber !== undefined && entry.episodeNumber !== undefined
      ? `S${codeNumber(entry.seasonNumber, 2)}E${codeNumber(entry.episodeNumber, 2)}`
      : undefined;

  let status: string;
  if (entry.state === "ready") status = formatFileSize(entry.size);
  else if (entry.state === "failed")
    status =
      entry.error === "space"
        ? t("web.downloads.offline.status.noSpace")
        : t("web.downloads.offline.status.failed");
  else if (entry.state === "downloading")
    status = t("web.downloads.offline.status.downloading", {
      received: formatFileSize(entry.received),
      size: formatFileSize(entry.size),
    });
  else if (entry.preparing?.progress !== undefined)
    status = t("web.downloads.offline.status.preparingPercent", {
      percent: Math.round(entry.preparing.progress * 100),
    });
  else status = t("web.downloads.offline.status.preparing");

  const fraction =
    entry.state === "downloading" && entry.size > 0
      ? entry.received / entry.size
      : entry.state === "preparing"
        ? (entry.preparing?.progress ?? 0)
        : undefined;

  const remove = async () => {
    setBusy(true);
    try {
      await deleteOfflineDownload(entry);
    } catch {
      toast.error(t("web.downloads.offline.deleteFailed"));
      setBusy(false);
    }
  };

  const retry = async () => {
    setBusy(true);
    try {
      await startOfflineDownload({
        contentId: entry.contentId,
        episodeId: entry.episodeId,
        quality: entry.quality as DownloadQuality,
        title: entry.title,
        seriesTitle: entry.seriesTitle,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        year: entry.year,
      });
    } catch {
      toast.error(t("web.downloads.offline.startFailed"));
    } finally {
      setBusy(false);
    }
  };

  const title = (
    <>
      <span className="text-foreground block truncate text-sm font-medium">
        {entry.seriesTitle ?? entry.title}
      </span>
      {entry.seriesTitle && (
        <span className="text-muted-foreground block truncate text-xs">
          {episode
            ? t("web.downloads.offline.titleWithContext", { context: episode, title: entry.title })
            : entry.title}
        </span>
      )}
    </>
  );

  return (
    <li className="border-border/50 bg-card flex items-center gap-3 rounded-xl border p-3">
      <div className="bg-muted flex h-20 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md">
        {poster ? (
          <img src={poster} alt="" className="h-full w-full object-cover" />
        ) : (
          <Film className="text-muted-foreground size-5" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {entry.state === "ready" ? (
          <Link to={`/downloaded/${encodeURIComponent(entry.id)}`} className="block">
            {title}
          </Link>
        ) : (
          title
        )}
        <span className="text-muted-foreground mt-1 block text-xs">{status}</span>
        {fraction !== undefined && (
          <div className="bg-muted mt-1.5 h-1 overflow-hidden rounded-full">
            <div
              className="bg-primary h-full rounded-full transition-[width]"
              style={{ width: `${Math.round(fraction * 100)}%` }}
            />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {entry.state === "ready" && (
          <Button asChild size="icon" variant="ghost" aria-label={t("web.downloads.offline.play")}>
            <Link to={`/downloaded/${encodeURIComponent(entry.id)}`}>
              <Play className="size-4" />
            </Link>
          </Button>
        )}
        {entry.state === "failed" && online && (
          <Button
            size="icon"
            variant="ghost"
            disabled={busy}
            onClick={() => void retry()}
            aria-label={t("web.downloads.offline.retry")}
          >
            <RotateCcw className="size-4" />
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          disabled={busy}
          onClick={() => void remove()}
          aria-label={t("web.downloads.offline.delete")}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
        </Button>
      </div>
    </li>
  );
}

/** Movies and episodes downloaded into this browser; works with no connection. */
export default function Downloaded() {
  const t = useT();
  const online = useOnline();
  const entries = useOfflineEntries();
  const room = useRoom(entries?.length);
  const fetching = entries?.some(
    (entry) => entry.state === "preparing" || entry.state === "downloading",
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold sm:text-3xl">
          <Download className="h-6 w-6 sm:h-7 sm:w-7" />
          {t("web.downloads.offline.title")}
        </h1>
        {!online && (
          <span className="bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs">
            <CloudOff className="size-3.5" />
            {t("web.downloads.offline.offline")}
          </span>
        )}
      </div>

      {entries === null ? null : entries.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("web.downloads.offline.empty")}</p>
      ) : (
        <ul className="list-none space-y-2">
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} online={online} />
          ))}
        </ul>
      )}

      <div className="text-muted-foreground mt-6 space-y-1 text-xs">
        {fetching && online && <p>{t("web.downloads.offline.keepOpen")}</p>}
        {room.free !== undefined && (
          <p>{t("web.downloads.offline.free", { size: formatFileSize(room.free) })}</p>
        )}
        {room.kept === false && (entries?.length ?? 0) > 0 && (
          <p>{t("web.downloads.offline.notKept")}</p>
        )}
      </div>
    </div>
  );
}
