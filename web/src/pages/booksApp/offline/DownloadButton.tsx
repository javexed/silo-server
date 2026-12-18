import { CircleArrowDown, CircleCheck, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useT } from "@/i18n";
import { offlineAppAvailable } from "@/lib/books/offlineApp";
import type { FileVersion } from "@/api/types";
import { chooseFile, readsInBooks } from "../reader/booksFile";
import { useBookDownload, type BookToDownload } from "./downloads";
import VoiceDownload from "./VoiceDownload";

/**
 * Under the Read button: keeps the book on this device to read with no
 * connection, or says it is kept and offers to remove it.
 */
export default function DownloadButton({
  book,
  versions,
}: {
  book: Omit<BookToDownload, "file">;
  versions: readonly FileVersion[];
}) {
  const t = useT();
  const { user } = useAuth();
  const { state, start, remove } = useBookDownload(book.contentId);
  const file = chooseFile(versions);
  if (!offlineAppAvailable() || !readsInBooks(file) || state === "unknown") return null;
  if (!user?.download_allowed && state !== "downloaded") return null;

  if (state === "downloaded") {
    return (
      <div className="grid">
        <div className="flex min-h-11 items-center justify-center gap-3 text-sm">
          <span className="text-muted-foreground flex items-center gap-1.5">
            <CircleCheck aria-hidden="true" className="text-primary size-4" />
            {t("web.books.app.offline.downloaded")}
          </span>
          <button
            type="button"
            onClick={() => void remove()}
            className="text-primary min-h-11 px-1 font-medium"
          >
            {t("web.books.app.offline.remove")}
          </button>
        </div>
        <VoiceDownload contentId={book.contentId} />
      </div>
    );
  }

  const downloading = state === "downloading";
  return (
    <div className="grid gap-1">
      <Button
        variant="secondary"
        size="lg"
        disabled={downloading}
        onClick={() => void start({ ...book, file })}
        className="min-h-11 rounded-full"
      >
        {downloading ? (
          <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
        ) : (
          <CircleArrowDown aria-hidden="true" className="size-5" />
        )}
        {downloading ? t("web.books.app.offline.downloading") : t("web.books.app.offline.download")}
      </Button>
      {state === "failed" && (
        <p role="alert" className="text-destructive text-center text-sm">
          {t("web.books.app.offline.failed")}
        </p>
      )}
    </div>
  );
}
