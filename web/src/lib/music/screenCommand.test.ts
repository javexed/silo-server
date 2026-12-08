import { describe, expect, it } from "vitest";

import { isAppPath, readQueueSource, readRadioSeed, readScreenCommand } from "./screenCommand";

describe("a command a screen is sent", () => {
  it("is read as the commands are written", () => {
    expect(readScreenCommand({ name: "next" })).toEqual({ name: "next" });
    expect(
      readScreenCommand({
        name: "play",
        track_ids: ["a", "b"],
        start_index: 1,
        shuffle: true,
        source: { kind: "album", title: "Blue", href: "/music/albums/blue" },
        position: 12.5,
      }),
    ).toEqual({
      name: "play",
      track_ids: ["a", "b"],
      start_index: 1,
      shuffle: true,
      source: { kind: "album", title: "Blue", href: "/music/albums/blue" },
      position: 12.5,
    });
    expect(readScreenCommand({ name: "jump", position: 720, track_id: "t" })).toEqual({
      name: "jump",
      position: 720,
      track_id: "t",
    });
    expect(
      readScreenCommand({ name: "pack_setting", pack: "bars", key: "bars", value: 64 }),
    ).toEqual({ name: "pack_setting", pack: "bars", key: "bars", value: 64 });
  });

  it("is refused when it is not one", () => {
    for (const data of [
      null,
      "next",
      {},
      { name: "explode" },
      { name: "play", track_ids: [], start_index: 0 },
      { name: "play", track_ids: ["a", 7], start_index: 0 },
      { name: "play", track_ids: ["a"], start_index: 1 },
      { name: "play", track_ids: ["a"], start_index: 0.5 },
      { name: "play", track_ids: Array.from({ length: 501 }, (_, i) => `t${i}`), start_index: 0 },
      { name: "add", track_ids: "a" },
      { name: "jump", position: -1 },
      { name: "remove", position: 1.5 },
      { name: "jump", position: 3, track_id: 4 },
      { name: "seek", position: Number.NaN },
      { name: "volume", volume: "loud" },
      { name: "volume", volume: 1, muted: "yes" },
      { name: "autoplay", on: 1 },
      { name: "pack_setting", pack: "bars", key: "bars", value: { deep: true } },
      { name: "pack_settings_reset" },
      { name: "radio", seed: { kind: "track", trackId: "a" }, title: "A", href: "//evil.example" },
      { name: "radio", seed: { kind: "everything" }, title: "A", href: "/music" },
    ]) {
      expect(readScreenCommand(data)).toBeNull();
    }
  });

  it("brings numbers into their range", () => {
    expect(readScreenCommand({ name: "volume", volume: 7 })).toEqual({ name: "volume", volume: 1 });
    expect(readScreenCommand({ name: "volume", volume: -2, muted: true })).toEqual({
      name: "volume",
      volume: 0,
      muted: true,
    });
    expect(readScreenCommand({ name: "seek", position: -5 })).toEqual({
      name: "seek",
      position: 0,
    });
    expect(readScreenCommand({ name: "seek", position: 1e12 })).toEqual({
      name: "seek",
      position: 86_400,
    });
  });

  it("drops a source that is no page of the app, and keeps the queue", () => {
    const play = readScreenCommand({
      name: "play",
      track_ids: ["a"],
      start_index: 0,
      source: { kind: "album", title: "A", href: "https://evil.example/" },
    });
    expect(play).toMatchObject({ name: "play", track_ids: ["a"], source: null });
  });
});

describe("a queue's source and a radio's seed", () => {
  it("name a page of the app", () => {
    expect(isAppPath("/music/albums/1?x=1")).toBe(true);
    for (const href of [
      "",
      "music",
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "/a\nb",
      7,
    ]) {
      expect(isAppPath(href)).toBe(false);
    }
  });

  it("are read only as one of their kinds", () => {
    expect(readQueueSource({ kind: "playlist", title: "P", href: "/music/playlists/1" })).toEqual({
      kind: "playlist",
      title: "P",
      href: "/music/playlists/1",
    });
    expect(readQueueSource({ kind: "website", title: "P", href: "/x" })).toBeNull();
    expect(readQueueSource({ kind: "album", title: 3, href: "/x" })).toBeNull();
    expect(readRadioSeed({ kind: "genre", genre: "folk" })).toEqual({
      kind: "genre",
      genre: "folk",
    });
    expect(readRadioSeed({ kind: "tracks", trackIds: ["a", "b"] })).toEqual({
      kind: "tracks",
      trackIds: ["a", "b"],
    });
    expect(readRadioSeed({ kind: "track" })).toBeNull();
    expect(readRadioSeed({ kind: "tracks", trackIds: [] })).toBeNull();
  });
});
