import { afterEach, describe, expect, it, vi } from "vitest";

import { bandLevel, beatDetector, lowPower, visualizerTapOf } from "./visualizerTap";
import type { CapturingAudio } from "./visualizerSupport";

describe("visualizerTapOf", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // A captured stream as Chromium keeps it: a track skipped to is added
  // beside the one before, which stays live and is silent from then on.
  const fakeBrowser = () => {
    const sources: { tracks: string[]; disconnected: boolean }[] = [];
    class FakeMediaStream {
      constructor(readonly tracks: { id: string; readyState: string }[]) {}
      getAudioTracks() {
        return this.tracks;
      }
    }
    const node = () => ({ connect: vi.fn(), smoothingTimeConstant: 0, fftSize: 0 });
    class FakeAudioContext {
      createGain = node;
      createAnalyser = node;
      createMediaStreamSource(stream: FakeMediaStream) {
        const source = {
          tracks: stream.getAudioTracks().map((track) => track.id),
          disconnected: false,
        };
        sources.push(source);
        return { connect: vi.fn(), disconnect: () => (source.disconnected = true) };
      }
    }
    vi.stubGlobal("MediaStream", FakeMediaStream);
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const stream = Object.assign(new EventTarget(), {
      tracks: [] as { id: string; readyState: string }[],
      getAudioTracks() {
        return this.tracks;
      },
    });
    const add = (id: string) => {
      const track = { id, readyState: "live" };
      stream.tracks.push(track);
      stream.dispatchEvent(Object.assign(new Event("addtrack"), { track }));
    };
    const removeAll = () => {
      for (const track of stream.tracks.splice(0)) {
        stream.dispatchEvent(Object.assign(new Event("removetrack"), { track }));
      }
    };
    const audio = { captureStream: () => stream } as unknown as CapturingAudio;
    return { sources, add, removeAll, audio };
  };

  it("listens to the newest track of the stream, not the one whose id sorts first", () => {
    const { sources, add, removeAll, audio } = fakeBrowser();
    expect(visualizerTapOf(audio)).not.toBeNull();
    expect(sources).toHaveLength(0);
    add("f1");
    expect(sources.map((source) => source.tracks)).toEqual([["f1"]]);
    // Skipped to the next track of the queue: "0a" sorts before "f1".
    add("0a");
    expect(sources.map((source) => source.tracks)).toEqual([["f1"], ["0a"]]);
    expect(sources[0]!.disconnected).toBe(true);
    // And back again: "zz" sorts after both.
    add("zz");
    expect(sources.at(-1)!.tracks).toEqual(["zz"]);
    // A track that ended by itself takes all of them with it, then comes anew.
    removeAll();
    expect(sources.at(-1)!.disconnected).toBe(true);
    add("01");
    expect(sources.at(-1)!.tracks).toEqual(["01"]);
    expect(sources.at(-1)!.disconnected).toBe(false);
    expect(sources.filter((source) => !source.disconnected)).toHaveLength(1);
  });
});

describe("beatDetector", () => {
  it("hears a kick that stands out of the low end, not the low end itself", () => {
    const heard = beatDetector();
    const beats: number[] = [];
    // A bass line at one level, with a kick four times as strong every half second.
    for (let now = 0; now < 4000; now += 33) {
      const kick = now % 500 < 33 && now >= 1000;
      if (heard(kick ? 4e-3 : 1e-3, now)) beats.push(now);
    }
    expect(beats.length).toBe(6);
    for (const at of beats) expect(at % 500).toBeLessThan(33);
  });

  it("is quiet in a quiet low end and keeps beats apart", () => {
    const heard = beatDetector();
    let beats = 0;
    for (let now = 0; now < 2000; now += 33) if (heard(now % 66 === 0 ? 4e-8 : 1e-9, now)) beats++;
    expect(beats).toBe(0);
    const close = beatDetector();
    for (let now = 0; now < 1000; now += 33) close(1e-3, now);
    expect(close(5e-3, 1000)).toBe(true);
    expect(close(1e-1, 1100)).toBe(false);
  });
});

describe("lowPower", () => {
  it("adds up the bins of the low end", () => {
    const decibels = new Float32Array(512).fill(-Infinity);
    decibels[1] = -30;
    decibels[3] = -30;
    decibels[100] = 0;
    expect(lowPower(decibels, 48000)).toBeCloseTo(2e-3, 6);
  });
});

describe("bandLevel", () => {
  const levels = (fill: (hz: number) => number) => {
    const bins = new Uint8Array(512);
    for (let bin = 0; bin < bins.length; bin++) bins[bin] = fill((bin * 48000) / 1024);
    return bins;
  };

  it("is nothing for silence and for a part of the sound that is quiet", () => {
    expect(
      bandLevel(
        levels(() => 0),
        48000,
        250,
        2000,
      ),
    ).toBe(0);
    expect(
      bandLevel(
        levels(() => 60),
        48000,
        250,
        2000,
      ),
    ).toBe(0);
  });

  it("hears its own part of the sound only", () => {
    const middle = levels((hz) => (hz >= 250 && hz < 2000 ? 220 : 0));
    expect(bandLevel(middle, 48000, 250, 2000)).toBeGreaterThan(0.6);
    expect(bandLevel(middle, 48000, 2000, 8000)).toBe(0);
    expect(
      bandLevel(
        levels(() => 255),
        48000,
        2000,
        8000,
      ),
    ).toBe(1);
  });
});
