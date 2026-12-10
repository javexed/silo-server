import { Suspense, lazy, useLayoutEffect } from "react";
import { Navigate, Route, Routes } from "react-router";

import { booksAppHref, linkBooksAppManifest } from "@/lib/books/app";
import "../booksApp.css";
import BooksDownloads from "./BooksDownloads";

const BooksReader = lazy(() => import("../reader/BooksReader"));

/**
 * Silo Books with no connection to the server (the session could not be
 * restored for want of a network): the books downloaded to this device, and
 * the reader for them. Everything else comes back with the connection.
 */
export default function BooksOffline() {
  useLayoutEffect(() => {
    linkBooksAppManifest(true);
    return () => linkBooksAppManifest(false);
  }, []);
  return (
    <div className="books-app bg-background text-foreground min-h-dvh">
      <Routes>
        <Route
          path="books/:contentId/read"
          element={
            <Suspense fallback={null}>
              <BooksReader offline />
            </Suspense>
          }
        />
        <Route path="downloads" element={<BooksDownloads offline />} />
        <Route path="*" element={<Navigate to={booksAppHref("downloads")} replace />} />
      </Routes>
    </div>
  );
}
