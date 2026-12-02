import { Heart } from "lucide-react";

import { loadErrorDescription } from "@/components/loadErrorDescription";
import MusicTrackList from "@/components/music/MusicTrackList";
import MusicTrackListPage from "@/components/music/MusicTrackListPage";
import PageUnavailable from "@/components/PageUnavailable";
import { useLikedTracks } from "@/hooks/queries/musicTracks";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useT } from "@/i18n";
import { buildPersonalCatalogHref } from "@/pages/catalogSearchParams";

/** Liked songs: the tracks the profile has given a heart, newest first. */
export default function MusicLikedSongs() {
  const t = useT();
  const title = t("web.music.liked.title");
  useDocumentTitle(title);
  const liked = useLikedTracks();

  if (liked.isError && !liked.data) {
    return (
      <PageUnavailable
        title={t("web.music.liked.loadFailed")}
        description={loadErrorDescription(liked.error)}
        onRetry={() => void liked.refetch()}
        retrying={liked.isFetching}
      />
    );
  }

  return (
    <MusicTrackListPage
      backTo={buildPersonalCatalogHref("favorites")}
      eyebrow={t("web.music.playlist.kind")}
      title={title}
      icon={<Heart className="size-10 fill-current text-red-400 sm:size-12" />}
      tracks={liked.data}
      loading={liked.isLoading}
      source={{ kind: "liked", title, href: "/music/liked" }}
      empty={
        <p className="text-muted-foreground py-10 text-center text-sm">
          {t("web.music.liked.empty")}
        </p>
      }
    >
      {({ currentTrackId, playing, playFrom }) => (
        <MusicTrackList
          tracks={liked.data ?? []}
          label={title}
          currentTrackId={currentTrackId}
          playing={playing}
          onPlay={playFrom}
        />
      )}
    </MusicTrackListPage>
  );
}
