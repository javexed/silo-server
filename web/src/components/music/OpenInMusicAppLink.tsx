import { ExternalLink } from "lucide-react";

import ViewTransitionLink from "@/components/ViewTransitionLink";
import { useT } from "@/i18n";
import { MUSIC_APP_PATH } from "@/lib/music/app";
import { cn } from "@/lib/utils";
import { storage } from "@/utils/storage";

/**
 * On the full site's music pages: the way into Silo Music, which opens on the
 * music library the link was followed from.
 */
export default function OpenInMusicAppLink({
  libraryId,
  onNavigate,
  className,
}: {
  libraryId: number;
  onNavigate?: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <ViewTransitionLink
      to={MUSIC_APP_PATH}
      onClick={() => {
        storage.set(storage.KEYS.MUSIC_APP_LIBRARY, String(libraryId));
        onNavigate?.();
      }}
      className={cn(
        "text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 text-sm font-semibold",
        className,
      )}
    >
      <ExternalLink aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
      {t("web.music.app.open")}
    </ViewTransitionLink>
  );
}
