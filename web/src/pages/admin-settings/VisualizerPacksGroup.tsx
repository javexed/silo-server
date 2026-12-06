import { useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";

import type { components } from "@/api/v2/schema";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  useAdminVisualizerPacks,
  useDeleteVisualizerPack,
  useSetVisualizerPackEnabled,
  useUploadVisualizerPack,
} from "@/hooks/queries/admin/musicVisualizerPacks";
import { useT } from "@/i18n";
import { FieldGroup } from "./FieldGroup";

type Pack = components["schemas"]["MusicVisualizerPack"];

/**
 * The visualizer packs of the music television: the ones that ship with the
 * server, and the ones an administrator uploads, which can be disabled and
 * removed. A pack is somebody's code; the server shows it sandboxed
 * (docs/architecture/music-visualizer-packs.md).
 */
export function VisualizerPacksGroup() {
  const t = useT();
  const list = useAdminVisualizerPacks();
  const upload = useUploadVisualizerPack();
  const setEnabled = useSetVisualizerPackEnabled();
  const remove = useDeleteVisualizerPack();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Pack | null>(null);
  if (!list.data) return null;
  const { packs, uploads_available: uploadsAvailable, max_upload_bytes: maxBytes } = list.data;

  const pick = (file: File | undefined) => {
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (file.size > maxBytes) {
      setError(
        t("web.admin.settings.playback.visualizerPacks.tooLarge", {
          megabytes: Math.floor(maxBytes / (1 << 20)),
        }),
      );
      return;
    }
    upload.mutate({ file });
  };

  return (
    <FieldGroup
      label={t("web.admin.settings.playback.visualizerPacks.group")}
      actions={
        uploadsAvailable && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".zip,application/zip"
              className="sr-only"
              tabIndex={-1}
              aria-label={t("web.admin.settings.playback.visualizerPacks.fileLabel")}
              onChange={(event) => pick(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileRef.current?.click()}
              disabled={upload.isPending}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {t("web.admin.settings.playback.visualizerPacks.upload")}
            </Button>
          </>
        )
      }
    >
      {error ? <p className="text-destructive py-2 text-sm">{error}</p> : null}
      <ul className="divide-border/60 divide-y">
        {packs.map((pack) => (
          <li key={pack.id} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block w-fit max-w-full truncate text-sm font-medium">
                {pack.name}
              </span>
              <span dir="auto" className="text-muted-foreground block truncate text-xs">
                {[pack.version, pack.author].filter(Boolean).join(" · ")}
              </span>
            </span>
            {pack.builtin ? (
              <span className="text-muted-foreground text-xs">
                {t("web.admin.settings.playback.visualizerPacks.builtin")}
              </span>
            ) : (
              <>
                <Switch
                  checked={pack.enabled}
                  disabled={setEnabled.isPending}
                  aria-label={t("web.admin.settings.playback.visualizerPacks.enable", {
                    name: pack.name,
                  })}
                  onCheckedChange={(enabled) => setEnabled.mutate({ id: pack.id, enabled })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("web.admin.settings.playback.visualizerPacks.removeLabel", {
                    name: pack.name,
                  })}
                  onClick={() => setConfirmRemove(pack)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        title={t("web.admin.settings.playback.visualizerPacks.removeTitle", {
          name: confirmRemove?.name ?? "",
        })}
        description={t("web.admin.settings.playback.visualizerPacks.removeDescription")}
        confirmLabel={t("web.admin.settings.playback.visualizerPacks.remove")}
        variant="destructive"
        isPending={remove.isPending}
        onConfirm={() => {
          if (confirmRemove) remove.mutate({ id: confirmRemove.id });
          setConfirmRemove(null);
        }}
      />
    </FieldGroup>
  );
}
