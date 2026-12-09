import { lazy, useLayoutEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";

import PageUnavailable from "@/components/PageUnavailable";
import { Button } from "@/components/ui/button";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { UICustomizationProvider } from "@/contexts/UICustomizationProvider";
import { useT } from "@/i18n";
import { BOOKS_APP, BOOKS_APP_HOME, BOOKS_APP_PATH } from "@/lib/books/app";
import { linkAppManifest } from "@/lib/installableApp";
import { forgetStaleInstallPrompt } from "@/lib/installPrompt";
import BooksAppHome from "./BooksAppHome";
import { useBooksAppLibraries } from "./booksLibraryChoice";
import BooksAppShell from "./BooksAppShell";

const EbookReader = lazy(() => import("@/pages/EbookReader"));
const BooksAppAuthor = lazy(() => import("./BooksAppAuthor"));
const BooksAppBook = lazy(() => import("./BooksAppBook"));
const BooksAppLibrary = lazy(() => import("./BooksAppLibrary"));
const BooksAppSearch = lazy(() => import("./BooksAppSearch"));

/** What the app shows a profile that has no ebook library to open. */
function NoEbookLibrary() {
  const t = useT();
  return (
    <div className="px-4 py-6 sm:px-6 lg:px-10">
      <PageUnavailable
        title={t("web.books.app.noLibrary.title")}
        description={t("web.books.app.noLibrary.body")}
      >
        <Button asChild variant="secondary">
          <ViewTransitionLink to="/">{t("web.books.app.backToSilo")}</ViewTransitionLink>
        </Button>
      </PageUnavailable>
    </div>
  );
}

/**
 * Silo Books: the ebooks of Silo in a frame of their own, under /read/. Its
 * own home, library, search and book pages, and the full site's reader, which
 * comes back to the book's page in the app.
 */
export default function BooksApp() {
  useBooksAppManifest();
  const { pathname, search, hash } = useLocation();
  // The app's scope is /read/: /read on its own is outside it.
  if (pathname === BOOKS_APP_PATH) {
    return <Navigate to={`${BOOKS_APP_HOME}${search}${hash}`} replace />;
  }
  return (
    <UICustomizationProvider>
      <Routes>
        {/* The reader fills the window, without the app's frame. */}
        <Route path="books/:contentId/read" element={<EbookReader />} />
        <Route path="*" element={<BooksAppPages />} />
      </Routes>
    </UICustomizationProvider>
  );
}

/** The app in its own frame: a sidebar or tabs around its pages. */
function BooksAppPages() {
  const { libraries, library } = useBooksAppLibraries();
  const none = libraries !== undefined && library === null;
  return (
    <BooksAppShell>
      {none ? (
        <NoEbookLibrary />
      ) : (
        <Routes>
          <Route index element={<BooksAppHome />} />
          <Route path="search" element={<BooksAppSearch />} />
          <Route path="library" element={<BooksAppLibrary />} />
          <Route path="books/:id" element={<BooksAppBook />} />
          <Route path="authors/:id" element={<BooksAppAuthor />} />
          <Route path="*" element={<Navigate to={BOOKS_APP_HOME} replace />} />
        </Routes>
      )}
    </BooksAppShell>
  );
}

/**
 * While the app is up the page links the app's manifest, so that installing
 * it installs Silo Books and not the whole site. The site's own comes back
 * when the app is left.
 */
function useBooksAppManifest() {
  useLayoutEffect(() => {
    linkAppManifest(BOOKS_APP);
    // An offer the browser made for the site's manifest installs the site.
    forgetStaleInstallPrompt();
    return () => {
      linkAppManifest(null);
      forgetStaleInstallPrompt();
    };
  }, []);
}
