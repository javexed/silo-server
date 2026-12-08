import { beforeEach, describe, expect, it } from "vitest";

import type { MusicTrack } from "@/lib/music/tracks";
import { EMPTY_MUSIC_QUEUE, musicQueueReducer, type MusicQueueState } from "./musicQueue";
import {
  clearMusicQueue,
  loadMusicQueue,
  MAX_KEPT_TRACKS,
  refreshMusicQueue,
  saveMusicPosition,
  saveMusicQueue,
  snapshotMusicQueue,
} from "./musicQueueStore";

function track(id: string, extra: Partial<MusicTrack> = {}): MusicTrack {
  return {
    contentId: id,
    fileId: 1,
    title: id,
    albumId: "album",
    albumTitle: "Album",
    disc: 1,
    number: 1,
    durationSeconds: 100,
    posterUrl: `/covers/${id}?signature=short-lived`,
    ...extra,
  };
}

function queueOf(ids: string[], startIndex = 0): MusicQueueState {
  return musicQueueReducer(EMPTY_MUSIC_QUEUE, {
    type: "load",
    tracks: ids.map((id) => track(id)),
    startIndex,
    shuffle: false,
    source: { kind: "album", title: "Album", href: "/item/album" },
  });
}

describe("the kept music queue", () => {
  beforeEach(() => localStorage.clear());

  it("comes back for the profile that left it, with its place in the track", () => {
    const queue = queueOf(["a", "b", "c"], 1);
    saveMusicQueue("p1", queue);
    saveMusicPosition("p1", "b", 42.5);

    const kept = loadMusicQueue("p1");
    expect(kept?.seconds).toBe(42.5);
    expect(kept?.queue.tracks.map((entry) => entry.contentId)).toEqual(["a", "b", "c"]);
    expect(kept?.queue.position).toBe(1);
    expect(kept?.queue.source?.title).toBe("Album");
    expect(loadMusicQueue("p2")).toBeNull();
  });

  it("is kept without the covers' signed URLs", () => {
    saveMusicQueue("p1", queueOf(["a"]));
    expect(loadMusicQueue("p1")?.queue.tracks[0]?.posterUrl).toBeUndefined();
  });

  it("starts its track over when the place kept is another track's", () => {
    saveMusicQueue("p1", queueOf(["a", "b"], 1));
    saveMusicPosition("p1", "a", 30);
    expect(loadMusicQueue("p1")?.seconds).toBe(0);
  });

  it("is forgotten when the player is closed", () => {
    saveMusicQueue("p1", queueOf(["a"]));
    saveMusicQueue("p2", queueOf(["b"]));
    clearMusicQueue("p1");
    expect(loadMusicQueue("p1")).toBeNull();
    expect(loadMusicQueue("p2")?.queue.tracks).toHaveLength(1);
  });

  it("drops a kept source that is no page of the app, and keeps the queue", () => {
    for (const href of [
      "https://elsewhere.example/",
      "//elsewhere.example/",
      "javascript:alert(1)",
    ]) {
      const queue = { ...queueOf(["a"]), source: { kind: "album" as const, title: "A", href } };
      saveMusicQueue("p1", queue);
      const kept = loadMusicQueue("p1");
      expect(kept?.queue.tracks).toHaveLength(1);
      expect(kept?.queue.source).toBeNull();
    }
  });

  it("ignores what it cannot read", () => {
    localStorage.setItem("silo-music-queue", "{not json");
    expect(loadMusicQueue("p1")).toBeNull();
    localStorage.setItem(
      "silo-music-queue",
      JSON.stringify({ v: 1, profiles: { p1: { tracks: [track("a")], order: [3], position: 0 } } }),
    );
    expect(loadMusicQueue("p1")).toBeNull();
  });

  it("keeps the tracks around the one playing of a queue too long to keep whole", () => {
    const ids = Array.from({ length: MAX_KEPT_TRACKS + 300 }, (_, index) => `t${index}`);
    const shuffled = musicQueueReducer(queueOf(ids, 0), { type: "jump", position: 400 });
    const kept = snapshotMusicQueue(shuffled);
    expect(kept.tracks).toHaveLength(MAX_KEPT_TRACKS);
    expect(kept.tracks[kept.order[kept.position]!]!.contentId).toBe("t400");
    expect(kept.tracks[0]!.contentId).toBe("t300");
    expect(kept.shuffle).toBe(false);
  });
});

describe("refreshMusicQueue", () => {
  it("takes the tracks as they are now and drops the ones that are gone", () => {
    const kept = snapshotMusicQueue(queueOf(["a", "b", "c", "d"], 2));
    const now = new Map(
      [
        track("a", { posterUrl: "/new-a" }),
        track("c", { posterUrl: "/new-c" }),
        track("d", { fileId: 0 }),
      ].map((entry) => [entry.contentId, entry]),
    );
    const refreshed = refreshMusicQueue(kept, now);
    expect(refreshed?.tracks.map((entry) => entry.contentId)).toEqual(["a", "c"]);
    expect(refreshed?.tracks[refreshed.order[refreshed.position]!]).toMatchObject({
      contentId: "c",
      posterUrl: "/new-c",
    });
  });

  it("answers nothing when the track it stood on is gone", () => {
    const kept = snapshotMusicQueue(queueOf(["a", "b"], 1));
    expect(refreshMusicQueue(kept, new Map([["a", track("a")]]))).toBeNull();
  });
});

describe("restoring a queue", () => {
  it("brings it back standing at its place, and only into an empty queue", () => {
    const kept = snapshotMusicQueue(queueOf(["a", "b"], 1));
    const restored = musicQueueReducer(EMPTY_MUSIC_QUEUE, {
      type: "restore",
      queue: kept,
      seconds: 12,
    });
    expect(restored.position).toBe(1);
    expect(restored.restored).toEqual({ startCount: restored.startCount, seconds: 12 });

    const playing = queueOf(["x"]);
    expect(musicQueueReducer(playing, { type: "restore", queue: kept, seconds: 12 })).toBe(playing);
  });

  it("is not standing any more once another queue is loaded", () => {
    const kept = snapshotMusicQueue(queueOf(["a"]));
    const restored = musicQueueReducer(EMPTY_MUSIC_QUEUE, {
      type: "restore",
      queue: kept,
      seconds: 5,
    });
    const loaded = musicQueueReducer(restored, {
      type: "load",
      tracks: [track("z")],
      startIndex: 0,
      shuffle: false,
    });
    expect(loaded.restored).toBeUndefined();
  });
});
