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
    // Nothing follows the last track: the queue stays on it, not restarted.
    expect(musicQueueReducer(state, { type: "finished" })).toBe(state);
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
});
