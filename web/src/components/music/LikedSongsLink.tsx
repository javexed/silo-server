import { ChevronRight, Heart } from "lucide-react";

import { useMusicHref } from "@/components/music/musicHref";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { useLikedTracks } from "@/hooks/queries/musicTracks";
import { useT } from "@/i18n";

/** On the Favorites page: the way to Liked songs, once the profile has liked a track. */
export default function LikedSongsLink() {
  const t = useT();
  const resolve = useMusicHref();
  const count = useLikedTracks().data?.length ?? 0;
  if (count === 0) return null;
  return (
    <ViewTransitionLink
      to={resolve("/music/liked")}
      className="surface-panel hover:bg-muted/50 flex items-center gap-4 rounded-2xl border-0 p-4 transition-colors"
    >
      <span className="bg-muted flex size-12 shrink-0 items-center justify-center rounded-xl">
        <Heart aria-hidden className="size-5 fill-current text-red-400" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm font-semibold">{t("web.music.liked.title")}</span>
        <span className="text-muted-foreground text-xs">
          {t("web.music.album.trackCount", { count })}
        </span>
      </span>
      <ChevronRight aria-hidden className="text-muted-foreground size-5 rtl:rotate-180" />
    </ViewTransitionLink>
  );
}
