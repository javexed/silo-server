import { useState } from "react";
import { Link } from "react-router";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import {
  useDownloadCapability,
  type DownloadQuality,
  type DownloadQualityOption,
} from "@/hooks/queries/downloads";
import { offlineDownloadsSupported } from "@/lib/offlineVideo/store";
import { useOfflineEntries } from "@/lib/offlineVideo/useOfflineEntries";

/** What the offline copy is of: a movie, or an episode of a series. */
export interface OfflineDownloadTarget {
  contentId: string;
  episodeId?: string;
  /** The version shown; omitted when it has several parts (the server picks). */
  mediaFileId?: number;
  title: string;
  seriesTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  year?: number;
}

/** A quality that plays well on a phone without filling it. */
const PREFERRED_QUALITY: DownloadQuality = "5mbps";

function qualityLabel(
  t: ReturnType<typeof useT>,
  preset: DownloadQuality,
  option: DownloadQualityOption | undefined,
): string {
  if (preset === "original") return t("web.downloads.offline.quality.original");
  const mbps = Number.parseInt(preset, 10);
  return option?.max_height
    ? t("web.downloads.offline.quality.withHeight", { mbps, height: option.max_height })
    : t("web.downloads.offline.quality.bitrate", { mbps });
}

/**
 * Download into Silo to watch offline (the Downloaded screen), next to saving
 * the file itself. Shown only when the server offers downloads and this
 * browser can keep them.
 */
export default function OfflineDownloadSection({
  target,
  onStarted,
}: {
  target: OfflineDownloadTarget;
  onStarted: () => void;
}) {
  const t = useT();
  const supported = offlineDownloadsSupported();
  const { data: capability } = useDownloadCapability(supported);
  const entries = useOfflineEntries();
  const presets = capability?.quality_presets ?? [];
  const [quality, setQuality] = useState<DownloadQuality | null>(null);
  const [starting, setStarting] = useState(false);

  if (!supported || !capability?.enabled || !capability.download_allowed || presets.length === 0) {
    return null;
  }
  const chosen =
    quality ??
    (presets.includes(PREFERRED_QUALITY) ? PREFERRED_QUALITY : presets[presets.length - 1]!);
  const mediaItemId = target.episodeId ?? target.contentId;
  const existing = entries?.find(
    (entry) => entry.mediaItemId === mediaItemId && entry.state !== "failed",
  );

  const start = async () => {
    setStarting(true);
    try {
      const { startOfflineDownload } = await import("@/lib/offlineVideo/engine");
      await startOfflineDownload({ ...target, quality: chosen });
      toast.success(t("web.downloads.offline.started"));
      onStarted();
    } catch {
      toast.error(t("web.downloads.offline.startFailed"));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="border-border/50 bg-accent/30 space-y-3 rounded-xl border p-4">
      <p className="text-foreground text-sm font-medium">{t("web.downloads.offline.heading")}</p>
      {existing ? (
        <Button asChild variant="outline" className="w-full">
          <Link to="/downloaded" onClick={onStarted}>
            {t("web.downloads.offline.inDownloaded")}
          </Link>
        </Button>
      ) : (
        <div className="flex items-center gap-2">
          <select
            value={chosen}
            onChange={(event) => setQuality(event.target.value as DownloadQuality)}
            aria-label={t("web.downloads.offline.qualityLabel")}
            className="border-input bg-background h-9 min-w-0 flex-1 rounded-md border px-2 text-sm"
          >
            {presets.map((preset) => (
              <option key={preset} value={preset}>
                {qualityLabel(
                  t,
                  preset,
                  capability.quality_options.find((option) => option.preset === preset),
                )}
              </option>
            ))}
          </select>
          <Button onClick={() => void start()} disabled={starting} className="shrink-0">
            {starting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {t("web.downloads.offline.download")}
          </Button>
        </div>
      )}
    </div>
  );
}
