import { describe, expect, it } from "vitest";

import { buildPersonalCatalogHref } from "@/pages/catalogSearchParams";
import { isMusicAppPath, toMusicAppHref } from "./app";

describe("toMusicAppHref", () => {
  it("keeps music pages in the app", () => {
    expect(toMusicAppHref("/music/artists/812?libraryId=3")).toBe(
      "/listen/artists/812?libraryId=3",
    );
    expect(toMusicAppHref("/music/playlists/abc")).toBe("/listen/playlists/abc");
    expect(toMusicAppHref("/music/liked")).toBe("/listen/liked");
    expect(toMusicAppHref("/item/music_album%3Arain-dogs?libraryId=3")).toBe(
      "/listen/albums/music_album%3Arain-dogs?libraryId=3",
    );
  });

  it("turns a music library's pages into the app's home and library", () => {
    expect(toMusicAppHref("/library/3")).toBe("/listen");
    expect(toMusicAppHref("/library/3?tab=library")).toBe("/listen/library?tab=albums");
    expect(toMusicAppHref("/library/3?tab=library&type=artists")).toBe(
      "/listen/library?tab=artists",
    );
  });

  it("turns the pages a music page goes back to into the app's", () => {
    expect(toMusicAppHref("/")).toBe("/listen");
    expect(toMusicAppHref("/collections")).toBe("/listen/library?tab=playlists");
    expect(toMusicAppHref("/catalog?source=favorites")).toBe("/listen/library?tab=liked");
    // As Liked songs builds its way back.
    expect(toMusicAppHref(buildPersonalCatalogHref("favorites"))).toBe("/listen/library?tab=liked");
  });

  it("leaves the app's own links and other links alone", () => {
    expect(toMusicAppHref("/listen/library?tab=songs")).toBe("/listen/library?tab=songs");
    expect(toMusicAppHref("/settings/playback")).toBe("/settings/playback");
    expect(toMusicAppHref("https://example.org/item/1")).toBe("https://example.org/item/1");
  });
});

describe("isMusicAppPath", () => {
  it("matches the app's path and what is under it only", () => {
    expect(isMusicAppPath("/listen")).toBe(true);
    expect(isMusicAppPath("/listen/library")).toBe(true);
    expect(isMusicAppPath("/listening")).toBe(false);
    expect(isMusicAppPath("/music/liked")).toBe(false);
  });
});
