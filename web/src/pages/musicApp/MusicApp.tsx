import { lazy, useLayoutEffect } from "react";
import { Navigate, Route, Routes, useParams, useSearchParams } from "react-router";

import { MusicHrefContext } from "@/components/music/musicHref";
import PageUnavailable from "@/components/PageUnavailable";
import { parseOptionalLibraryId } from "@/components/sidebarItemNavigation";
import { Button } from "@/components/ui/button";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { UICustomizationProvider } from "@/contexts/UICustomizationProvider";
import { useCatalogItemDetail } from "@/hooks/queries/catalogRead";
import { useT } from "@/i18n";
import { MUSIC_APP_PATH, linkMusicAppManifest, toMusicAppHref } from "@/lib/music/app";
import { forgetStaleInstallPrompt } from "@/lib/music/installPrompt";
import { buildItemHref } from "@/lib/mediaNavigation";
import MusicAppHome from "./MusicAppHome";
import { useMusicAppLibraries } from "./musicLibraryChoice";
import MusicAppShell from "./MusicAppShell";

const ItemDetail = lazy(() => import("@/pages/ItemDetail/index"));
const MusicArtist = lazy(() => import("@/pages/MusicArtist"));
const MusicLikedSongs = lazy(() => import("@/pages/MusicLikedSongs"));
const MusicPlaylist = lazy(() => import("@/pages/MusicPlaylist"));
const MusicAppLibrary = lazy(() => import("./MusicAppLibrary"));
const MusicAppRadio = lazy(() => import("./MusicAppRadio"));
const MusicAppSearch = lazy(() => import("./MusicAppSearch"));
const MusicTv = lazy(() => import("./tv/MusicTv"));

/**
 * An album's page in the app: the full site's page of the item. Anything that
 * is not a music album belongs to the full site, and is shown there.
 */
function MusicAppAlbum() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const libraryId = parseOptionalLibraryId(searchParams.get("libraryId"));
  const { data: item } = useCatalogItemDetail(id, libraryId);
  if (id && item && item.type !== "music_album") {
    return <Navigate to={buildItemHref({ contentId: id, libraryId })} replace />;
  }
  return <ItemDetail />;
}

/** What the app shows a profile that has no music library to open. */
function NoMusicLibrary() {
  const t = useT();
  return (
    <PageUnavailable
      title={t("web.music.app.noLibrary.title")}
      description={t("web.music.app.noLibrary.body")}
    >
      <Button asChild variant="secondary">
        <ViewTransitionLink to="/">{t("web.music.app.backToSilo")}</ViewTransitionLink>
      </Button>
    </PageUnavailable>
  );
}

/**
 * Silo Music: the music pages of Silo in a frame of their own, at a path of
 * their own. The pages are the full site's (an album, an artist, a playlist,
 * Liked songs) with their links kept inside the app, and the app's own home,
 * search, library and radio.
 */
export default function MusicApp() {
  useMusicAppManifest();
  return (
    <UICustomizationProvider>
      <Routes>
        {/* The television frame: the same music for a screen across the room. */}
        <Route path="tv/*" element={<MusicTv />} />
        <Route path="*" element={<MusicAppPages />} />
      </Routes>
    </UICustomizationProvider>
  );
}

/** The app in its own frame: a sidebar or tabs around its pages. */
function MusicAppPages() {
  const { libraries, library } = useMusicAppLibraries();
  const none = libraries !== undefined && library === null;
  return (
    <MusicHrefContext.Provider value={toMusicAppHref}>
      <MusicAppShell>
        {none ? (
          <NoMusicLibrary />
        ) : (
          <Routes>
            <Route index element={<MusicAppHome />} />
            <Route path="search" element={<MusicAppSearch />} />
            <Route path="library" element={<MusicAppLibrary />} />
            <Route path="radio" element={<MusicAppRadio />} />
            <Route path="albums/:id" element={<MusicAppAlbum />} />
            <Route path="artists/:id" element={<MusicArtist />} />
            <Route path="playlists/:id" element={<MusicPlaylist />} />
            <Route path="liked" element={<MusicLikedSongs />} />
            <Route path="*" element={<Navigate to={MUSIC_APP_PATH} replace />} />
          </Routes>
        )}
      </MusicAppShell>
    </MusicHrefContext.Provider>
  );
}

/**
 * While the app is up the page links the app's manifest, so that installing
 * it installs Silo Music and not the whole site. The site's own comes back
 * when the app is left.
 */
function useMusicAppManifest() {
  useLayoutEffect(() => {
    linkMusicAppManifest(true);
    // An offer the browser made for the site's manifest installs the site.
    forgetStaleInstallPrompt();
    return () => {
      linkMusicAppManifest(false);
      forgetStaleInstallPrompt();
    };
  }, []);
}
