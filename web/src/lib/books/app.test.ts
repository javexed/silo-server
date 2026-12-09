import { afterEach, describe, expect, it } from "vitest";

import { linkAppManifest } from "@/lib/installableApp";
import { BOOKS_APP, booksBookHref, booksReadHref, isBooksAppPath } from "./app";

describe("Silo Books paths", () => {
  it("takes /read and what is under /read/, not the full site's reader", () => {
    expect(isBooksAppPath("/read")).toBe(true);
    expect(isBooksAppPath("/read/")).toBe(true);
    expect(isBooksAppPath("/read/books/1/read")).toBe(true);
    expect(isBooksAppPath("/reader/ebook/1")).toBe(false);
    expect(isBooksAppPath("/reading")).toBe(false);
  });

  it("opens the reader in the app and comes back to the book's page", () => {
    expect(booksBookHref("12", 7)).toBe("/read/books/12?libraryId=7");
    const href = new URL(booksReadHref("12", 7), "http://silo");
    expect(href.pathname).toBe("/read/books/12/read");
    expect(href.searchParams.get("backTo")).toBe("/read/books/12?libraryId=7");
    expect(href.searchParams.get("libraryId")).toBe("7");
  });
});

describe("linkAppManifest", () => {
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("links the app's manifest, icon and name, and the site's again", () => {
    document.head.innerHTML =
      '<link rel="manifest" href="/site.webmanifest" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" />';
    linkAppManifest(BOOKS_APP);
    const manifest = () => document.querySelector('link[rel="manifest"]')?.getAttribute("href");
    const icon = () => document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href");
    const title = () =>
      document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]')?.content;
    expect([manifest(), icon(), title()]).toEqual([
      "/books.webmanifest",
      "/books-app-icon-192.png",
      "Silo Books",
    ]);
    linkAppManifest(null);
    expect([manifest(), icon(), title()]).toEqual([
      "/site.webmanifest",
      "/apple-touch-icon.png",
      undefined,
    ]);
  });
});
