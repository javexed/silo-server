import { describe, expect, it } from "vitest";

import type { MusicTrack } from "@/lib/music/tracks";
import {
  currentTrack,
  EMPTY_MUSIC_QUEUE,
  hasNextTrack,
  musicQueueReducer,
  trackAfterFinish,
  type MusicQueueAction,
  type MusicQueueState,
} from "./musicQueue";

function track(n: number): MusicTrack {
  return {
    contentId: `t${n}`,
    fileId: n,
    title: `Track ${n}`,
    albumId: "album",
    albumTitle: "Album",
    disc: 1,
    number: n,
    durationSeconds: 180,
  };
}

const TRACKS = [track(1), track(2), track(3), track(4)];

function run(...actions: MusicQueueAction[]): MusicQueueState {
  return actions.reduce(musicQueueReducer, EMPTY_MUSIC_QUEUE);
}

function load(startIndex: number, shuffle = false): MusicQueueAction {
  // A fixed "random" keeps the shuffle the same on every run.
  return { type: "load", tracks: TRACKS, startIndex, shuffle, random: () => 0 };
}

function playing(state: MusicQueueState): string | undefined {
  return currentTrack(state)?.contentId;
}

describe("musicQueueReducer", () => {
  it("plays from the chosen track to the end, then stops", () => {
    let state = run(load(2));
    expect(playing(state)).toBe("t3");
    state = musicQueueReducer(state, { type: "finished" });
    expect(playing(state)).toBe("t4");

    expect(trackAfterFinish(state)).toBeNull();
    expect(hasNextTrack(state)).toBe(false);
    // Nothing follows the last track: the queue stays on it, not restarted,
    // and knows it has ended.
    const ended = musicQueueReducer(state, { type: "finished" });
    expect(ended).toEqual({ ...state, ended: true });
    expect(musicQueueReducer(ended, { type: "finished" })).toBe(ended);
    expect(musicQueueReducer(state, { type: "next" })).toBe(state);
  });

  it("wraps at both ends on repeat all", () => {
    let state = run(load(3), { type: "cycleRepeat" });
    expect(state.repeat).toBe("all");
    state = musicQueueReducer(state, { type: "finished" });
    expect(playing(state)).toBe("t1");
    state = musicQueueReducer(state, { type: "previous" });
    expect(playing(state)).toBe("t4");
  });

  it("replays the track on repeat one, while Next still moves on", () => {
    const state = run(load(1), { type: "cycleRepeat" }, { type: "cycleRepeat" });
    expect(state.repeat).toBe("one");
    const replayed = musicQueueReducer(state, { type: "finished" });
    expect(playing(replayed)).toBe("t2");
    // The same track again is still a new start for the player.
    expect(replayed.startCount).toBe(state.startCount + 1);
    expect(playing(musicQueueReducer(state, { type: "next" }))).toBe("t3");
  });

  it("shuffles around the chosen track and plays every track once", () => {
    let state = run(load(2, true));
    expect(playing(state)).toBe("t3");
    const played = [playing(state)];
    while (trackAfterFinish(state)) {
      state = musicQueueReducer(state, { type: "finished" });
      played.push(playing(state));
    }
    expect([...played].sort()).toEqual(["t1", "t2", "t3", "t4"]);
  });

  it("keeps the track playing when shuffle is switched on and off", () => {
    let state = run(load(1), { type: "toggleShuffle", random: () => 0 });
    expect(state.shuffle).toBe(true);
    expect(playing(state)).toBe("t2");
    expect(state.position).toBe(0);

    state = musicQueueReducer(state, { type: "finished" });
    const afterShuffle = playing(state);
    state = musicQueueReducer(state, { type: "toggleShuffle" });
    expect(playing(state)).toBe(afterShuffle);
    // Back in album order, the next track is the one after it on the album.
    const index = TRACKS.findIndex((entry) => entry.contentId === afterShuffle);
    expect(trackAfterFinish(state)?.contentId).toBe(TRACKS[index + 1]?.contentId);
  });

  it("goes back to the first track, not before it", () => {
    const state = run(load(0), { type: "previous" });
    expect(playing(state)).toBe("t1");
  });

  it("ignores a jump outside the queue", () => {
    const state = run(load(0));
    expect(musicQueueReducer(state, { type: "jump", position: 9 })).toBe(state);
    expect(playing(musicQueueReducer(state, { type: "jump", position: 3 }))).toBe("t4");
  });

  it("adds tracks after the last one without moving the track playing", () => {
    const source = { kind: "album" as const, title: "Album", href: "/item/album" };
    let state = musicQueueReducer(EMPTY_MUSIC_QUEUE, {
      type: "load",
      tracks: TRACKS,
      startIndex: 3,
      shuffle: true,
      source,
      random: () => 0,
    });
    expect(state.source).toEqual(source);
    const before = playing(state);
    const startCount = state.startCount;

    state = musicQueueReducer(state, { type: "append", tracks: [track(5), track(6)] });
    expect(playing(state)).toBe(before);
    expect(state.startCount).toBe(startCount);
    expect(state.order.slice(-2).map((index) => state.tracks[index]?.contentId)).toEqual([
      "t5",
      "t6",
    ]);
    // The queue is no longer only what it was started from.
    expect(state.source).toBeNull();
  });

  it("plays the first track added once the queue has ended", () => {
    let state = run(load(3), { type: "finished" });
    expect(state.ended).toBe(true);
    expect(playing(state)).toBe("t4");
    const startCount = state.startCount;

    state = musicQueueReducer(state, { type: "append", tracks: [track(5), track(6)] });
    expect(playing(state)).toBe("t5");
    expect(state.startCount).toBe(startCount + 1);
    expect(state.ended).toBe(false);
    expect(trackAfterFinish(state)?.contentId).toBe("t6");

    // Play after the end starts the last track again; the queue is no longer ended.
    state = run(load(3), { type: "finished" }, { type: "restart" });
    expect(state.ended).toBe(false);
    state = musicQueueReducer(state, { type: "append", tracks: [track(5)] });
    expect(playing(state)).toBe("t4");
  });

  it("marks tracks autoplay added and keeps what the queue plays from", () => {
    const source = { kind: "album" as const, title: "Album", href: "/item/album" };
    const radio = { kind: "track" as const, trackId: "t1" };
    let state = musicQueueReducer(EMPTY_MUSIC_QUEUE, {
      type: "load",
      tracks: TRACKS,
      startIndex: 3,
      shuffle: false,
      source,
      radio,
    });
    state = musicQueueReducer(state, { type: "append", tracks: [track(5)], autoplay: true });
    expect(state.source).toEqual(source);
    expect(state.radio).toEqual(radio);
    expect(state.tracks.map((entry) => Boolean(entry.autoplay))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(playing(state)).toBe("t4");
    // Autoplay that arrives after the last track ended starts playing.
    state = run(
      load(3),
      { type: "finished" },
      { type: "append", tracks: [track(5)], autoplay: true },
    );
    expect(playing(state)).toBe("t5");
  });

  it("removes a queued track, and it stays removed when shuffle is switched off", () => {
    let state = run(load(1));
    state = musicQueueReducer(state, { type: "remove", position: 2 });
    expect(state.order.map((index) => state.tracks[index]?.contentId)).toEqual(["t1", "t2", "t4"]);
    expect(playing(state)).toBe("t2");
    // A track before the one playing: the one playing keeps playing.
    state = musicQueueReducer(state, { type: "remove", position: 0 });
    expect(playing(state)).toBe("t2");
    expect(state.position).toBe(0);
    // Not the track playing, and nothing outside the queue.
    expect(musicQueueReducer(state, { type: "remove", position: 0 })).toBe(state);
    expect(musicQueueReducer(state, { type: "remove", position: 7 })).toBe(state);

    state = run(load(0, true), { type: "remove", position: 1 }, { type: "toggleShuffle" });
    expect(state.tracks).toHaveLength(3);
    expect(state.order).toEqual([0, 1, 2]);
    expect(playing(state)).toBe("t1");
  });

  it("plays tracks added to an empty queue", () => {
    const state = run({ type: "append", tracks: [track(7)] });
    expect(playing(state)).toBe("t7");
    expect(state.startCount).toBe(1);
  });
});
