import { Suspense, lazy, useEffect, useLayoutEffect } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router";

import PageUnavailable from "@/components/PageUnavailable";
import { Button } from "@/components/ui/button";
import { UICustomizationProvider } from "@/contexts/UICustomizationProvider";
import { useT } from "@/i18n";
import { BOOKS_APP_HOME, BOOKS_APP_PATH, linkBooksAppManifest } from "@/lib/books/app";
import { refreshBooksAppOffline } from "@/lib/books/offlineApp";
import BooksAppHome from "./BooksAppHome";
import BookSheet from "./BookSheet";
import { bookSheetOver } from "./bookSheet";
import { useBooksAppLibraries } from "./booksLibraryChoice";
import BooksAppShell from "./BooksAppShell";
import { useOfflineProgressSync } from "./offline/progressSync";
import { useVoicePackCollector } from "./offline/voicePack";

const BooksAppAuthor = lazy(() => import("./BooksAppAuthor"));
const BooksAppBook = lazy(() => import("./BooksAppBook"));
const BooksReader = lazy(() => import("./reader/BooksReader"));
const BooksAppLibrary = lazy(() => import("./BooksAppLibrary"));
const BooksAppSearch = lazy(() => import("./BooksAppSearch"));
const BooksDownloads = lazy(() => import("./offline/BooksDownloads"));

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
          <Link to="/">{t("web.books.app.backToSilo")}</Link>
        </Button>
      </PageUnavailable>
    </div>
  );
}

/**
 * Silo Books: the ebooks of Silo in a frame of their own, under /read/. Its
 * own home, library, search and book pages, and its own reader.
 */
export default function BooksApp() {
  useBooksAppManifest();
  useOfflineProgressSync();
  useVoicePackCollector();
  useEffect(() => {
    // When books are kept offline, keep this release's files too.
    void refreshBooksAppOffline().catch(() => undefined);
  }, []);
  const { pathname, search, hash } = useLocation();
  // The app's scope is /read/: /read on its own is outside it.
  if (pathname === BOOKS_APP_PATH) {
    return <Navigate to={`${BOOKS_APP_HOME}${search}${hash}`} replace />;
  }
  return (
    <UICustomizationProvider>
      <Routes>
        {/* The reader fills the window, without the app's frame. */}
        <Route
          path="books/:contentId/read"
          element={
            <Suspense fallback={null}>
              <BooksReader />
            </Suspense>
          }
        />
        <Route path="*" element={<BooksAppPages />} />
      </Routes>
    </UICustomizationProvider>
  );
}

/** The app in its own frame: a sidebar or tabs around its pages. */
function BooksAppPages() {
  const { libraries, library } = useBooksAppLibraries();
  const none = libraries !== undefined && library === null;
  const location = useLocation();
  // A book opened from a shelf: the shelf stays up, the book's page rises over it.
  const over = bookSheetOver(location);
  return (
    <BooksAppShell>
      {none ? (
        <NoEbookLibrary />
      ) : (
        <>
          <Routes location={over ?? location}>
            <Route index element={<BooksAppHome />} />
            <Route path="search" element={<BooksAppSearch />} />
            <Route path="library" element={<BooksAppLibrary />} />
            <Route path="downloads" element={<BooksDownloads />} />
            <Route path="books/:id" element={<BooksAppBook />} />
            <Route path="authors/:id" element={<BooksAppAuthor />} />
            <Route path="*" element={<Navigate to={BOOKS_APP_HOME} replace />} />
          </Routes>
          {over && (
            <Routes>
              <Route
                path="books/:id"
                element={
                  <BookSheet>
                    <Suspense fallback={null}>
                      <BooksAppBook />
                    </Suspense>
                  </BookSheet>
                }
              />
            </Routes>
          )}
        </>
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
    linkBooksAppManifest(true);
    return () => linkBooksAppManifest(false);
  }, []);
}
