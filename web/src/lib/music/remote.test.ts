import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: unknown[] = [];
vi.mock("@/api/v2/request", () => ({
  v2: vi.fn((_key: string, options: { body: unknown }) => {
    sent.push(options.body);
    return Promise.resolve(undefined);
  }),
}));

import {
  MUSIC_REMOTE_CLIENT_ID,
  musicRemoteTarget,
  musicScreenPosition,
  receiveMusicRemoteMessage,
  resetMusicRemote,
  sendMusicScreenCommand,
  setMusicRemoteListening,
  setMusicRemoteTarget,
  setMusicScreenHandler,
  type MusicScreenState,
} from "./remote";
import {
  cutMusicRemoteQueue,
  musicQueueOfScreen,
  musicScreenQueueOf,
  playCommandStart,
  screenQueuePosition,
} from "./remoteQueue";
import type { MusicTrack } from "./tracks";
import {
  guessMusicTvName,
  MUSIC_TV_VISUALIZER_STYLE_LABELS,
  MUSIC_TV_VISUALIZER_STYLES,
  musicTvSettings,
  nextMusicTvVisualizerStyle,
  setMusicTvSettings,
} from "./tvSettings";

const hello = (from: string, data: Record<string, unknown> = {}) => ({
  from,
  kind: "hello",
  data: { name: "TV", ready: true, queue_rev: 1, track_id: null, ...data },
});

function track(id: string): MusicTrack {
  return {
    contentId: id,
    fileId: 1,
    title: id,
    albumId: "album",
    albumTitle: "Album",
    disc: 1,
    number: 1,
    durationSeconds: 100,
  };
}

describe("the music remote", () => {
  beforeEach(() => {
    resetMusicRemote();
    sent.length = 0;
  });

  it("asks who is there when it starts listening, and knows a screen by its hello", () => {
    setMusicRemoteListening(true);
    expect(sent).toEqual([{ from: MUSIC_REMOTE_CLIENT_ID, kind: "discover" }]);

    receiveMusicRemoteMessage(hello("tv-1", { playing: true, position: 12, duration: 100 }));
    setMusicRemoteTarget("tv-1");
    const target = musicRemoteTarget();
    expect(target?.name).toBe("TV");
    expect(target?.ready).toBe(true);
    expect(target?.state?.playing).toBe(true);
  });

  it("ignores its own messages and the ones meant for another client", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello(MUSIC_REMOTE_CLIENT_ID));
    receiveMusicRemoteMessage({ ...hello("tv-1"), to: "someone-else" });
    setMusicRemoteTarget("tv-1");
    expect(musicRemoteTarget()).toBeNull();
  });

  it("keeps the queue a screen sent while its reports name the same one, and asks for a new one", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(
      hello("tv-1", { track_id: "a", queue: { ids: ["a", "b"], position: 0, repeat: "all" } }),
    );
    setMusicRemoteTarget("tv-1");
    sent.length = 0;

    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, track_id: "b" },
    });
    expect(musicRemoteTarget()?.state?.queue?.ids).toEqual(["a", "b"]);
    expect(musicRemoteTarget()?.state?.queue?.repeat).toBe("all");
    expect(sent).toEqual([]);

    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 2, track_id: "c" },
    });
    expect(musicRemoteTarget()?.state?.queue).toBeNull();
    expect(sent).toEqual([{ from: MUSIC_REMOTE_CLIENT_ID, kind: "discover", to: "tv-1" }]);
  });

  it("sends commands to the screen it controls, and to none when it controls none", async () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    sent.length = 0;
    await sendMusicScreenCommand({ name: "pause" });
    expect(sent).toEqual([]);
    setMusicRemoteTarget("tv-1");
    sent.length = 0;
    await sendMusicScreenCommand({ name: "seek", position: 30 });
    expect(sent).toEqual([
      {
        from: MUSIC_REMOTE_CLIENT_ID,
        kind: "command",
        to: "tv-1",
        data: { name: "seek", position: 30 },
      },
    ]);
  });

  it("lets go of a screen that says bye, and of every screen when it stops listening", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    receiveMusicRemoteMessage({ from: "tv-1", kind: "bye" });
    expect(musicRemoteTarget()).toBeNull();

    receiveMusicRemoteMessage(hello("tv-2"));
    setMusicRemoteTarget("tv-2");
    setMusicRemoteListening(false);
    expect(musicRemoteTarget()).toBeNull();
  });

  it("hands a screen's handler the discovery and the commands", () => {
    const onDiscover = vi.fn();
    const onCommand = vi.fn();
    setMusicScreenHandler({ onDiscover, onCommand });
    receiveMusicRemoteMessage({ from: "phone-1", kind: "discover" });
    receiveMusicRemoteMessage({ from: "phone-1", kind: "command", data: { name: "next" } });
    receiveMusicRemoteMessage({ from: "phone-1", kind: "command", data: {} });
    expect(onDiscover).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({ name: "next" }, "phone-1");
  });
});

describe("a screen's place in its track", () => {
  const state = (change: Partial<MusicScreenState>): MusicScreenState => ({
    playing: true,
    position: 10,
    duration: 60,
    volume: 1,
    muted: false,
    autoplay: true,
    trackId: "a",
    visualizerStyle: null,
    visualizerStyleName: null,
    packScene: null,
    packSceneCanNext: true,
    packSceneCanHide: false,
    packScenesHidden: 0,
    packSettings: null,
    visualizer: false,
    lyricsOverlay: null,
    milkdropScene: null,
    milkdropCanHide: false,
    milkdropHidden: 0,
    queueRev: 1,
    queue: null,
    receivedAt: 1000,
    ...change,
  });

  it("runs on while it plays, stands while paused, and stops at the end", () => {
    expect(musicScreenPosition(state({}), 6000)).toBe(15);
    expect(musicScreenPosition(state({ playing: false }), 6000)).toBe(10);
    expect(musicScreenPosition(state({}), 900_000)).toBe(60);
  });
});

describe("queues over the remote", () => {
  it("cuts a long queue around the track that starts", () => {
    const ids = Array.from({ length: 800 }, (_, index) => index);
    const cut = cutMusicRemoteQueue(ids, 400, 500);
    expect(cut.tracks).toHaveLength(500);
    expect(cut.tracks[cut.startIndex]).toBe(400);
    expect(cut.tracks[0]).toBe(300);
    expect(cutMusicRemoteQueue(ids, 790, 500).tracks.at(-1)).toBe(799);
    expect(cutMusicRemoteQueue([1, 2, 3], 9)).toEqual({
      tracks: [1, 2, 3],
      startIndex: 2,
      offset: 0,
    });
  });

  it("pictures a screen's queue from the tracks known, once the one playing is", () => {
    const reported = {
      ids: ["a", "b", "c"],
      offset: 0,
      position: 1,
      shuffle: false,
      repeat: "off" as const,
      source: null,
      radio: null,
      autoplayIds: ["c"],
    };
    expect(musicQueueOfScreen(reported, new Map([["a", track("a")]]))).toBeNull();
    const pictured = musicQueueOfScreen(
      reported,
      new Map([
        ["b", track("b")],
        ["c", track("c")],
      ]),
    );
    expect(pictured?.queue.tracks.map((entry) => entry.contentId)).toEqual(["b", "c"]);
    expect(pictured?.queue.position).toBe(0);
    expect(pictured?.queue.tracks[1]?.autoplay).toBe(true);
  });

  it("names a row of a long queue by its place in the screen's whole play order", () => {
    // The screen plays the 401st of 1000 tracks; it reports 500 of them from the 351st.
    const tracks = Array.from({ length: 1000 }, (_, index) => track(`t${index}`));
    const screen = {
      tracks,
      order: tracks.map((_, index) => index),
      position: 400,
      shuffle: false,
      repeat: "off" as const,
      source: null,
      radio: null,
      ended: false,
      startCount: 1,
    };
    const report = musicScreenQueueOf(screen);
    expect(report.offset).toBe(350);
    expect(report.position).toBe(50);
    const ids = report.ids as string[];
    // The phone knows every reported track but one before the row it uses.
    const known = new Map(ids.filter((id) => id !== "t380").map((id) => [id, track(id)]));
    const pictured = musicQueueOfScreen(
      {
        ids,
        offset: 350,
        position: 50,
        shuffle: false,
        repeat: "off",
        source: null,
        radio: null,
        autoplayIds: [],
      },
      known,
    )!;
    const row = pictured.queue.tracks.findIndex((entry) => entry.contentId === "t420");
    expect(row).toBe(69);
    const at = pictured.screenPositions[row]!;
    expect(at).toBe(420);
    expect(screenQueuePosition(screen, at, "t420")).toBe(420);
  });

  it("finds the track a remote meant when the screen's queue moved since", () => {
    const queue = {
      tracks: ["a", "b", "c", "b"].map(track),
      order: [0, 1, 2, 3],
    };
    expect(screenQueuePosition(queue, 1, "b")).toBe(1);
    // One track was taken off before it: the same track is one place earlier.
    expect(screenQueuePosition(queue, 3, "c")).toBe(2);
    expect(screenQueuePosition(queue, 2, "b")).toBe(1);
    expect(screenQueuePosition(queue, 1, "gone")).toBeNull();
    // An older remote names the place alone.
    expect(screenQueuePosition(queue, 2, undefined)).toBe(2);
    expect(screenQueuePosition(queue, 9, undefined)).toBeNull();
  });

  it("starts a play command at the copy of a track it names, past tracks left out", () => {
    const ids = ["a", "b", "x", "a", "c"];
    const playable = (id: string) => (id === "x" ? null : id);
    // The second "a" was named: it is the third of the tracks that stay.
    expect(playCommandStart(ids, 3, playable)).toEqual({ tracks: ["a", "b", "a", "c"], start: 2 });
    expect(playCommandStart(ids, 0, playable).start).toBe(0);
    // The track named cannot be played: the next one that can starts.
    expect(playCommandStart(ids, 2, playable).start).toBe(2);
    expect(playCommandStart(["a", "x"], 1, playable)).toEqual({ tracks: ["a"], start: 0 });
    expect(playCommandStart(["x"], 0, playable)).toEqual({ tracks: [], start: 0 });
  });
});

describe("the visualizer over the remote", () => {
  it("reads the style a screen reports, and none from a screen that reports none", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    expect(musicRemoteTarget()?.state?.visualizerStyle).toBeNull();
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, visualizer_style: "ring", visualizer: true },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({ visualizerStyle: "ring", visualizer: true });
  });

  it("reads whether a screen sets the lyrics over its picture, and nothing from one that does not say", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    receiveMusicRemoteMessage({ from: "tv-1", kind: "state", data: { queue_rev: 1 } });
    expect(musicRemoteTarget()?.state?.lyricsOverlay).toBeNull();
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, lyrics_overlay: true },
    });
    expect(musicRemoteTarget()?.state?.lyricsOverlay).toBe(true);
  });

  it("reads the Milkdrop scene a screen shows and how many it hides, and none from a screen that does not say", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    // A screen with the page of before: a style, and nothing of scenes.
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, visualizer_style: "milkdrop", visualizer: true },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({
      milkdropScene: null,
      milkdropCanHide: false,
      milkdropHidden: 0,
    });
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: {
        queue_rev: 1,
        visualizer_style: "milkdrop",
        visualizer: true,
        milkdrop_scene: "Mindblob",
        milkdrop_can_hide: true,
        milkdrop_hidden: 3,
      },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({
      milkdropScene: "Mindblob",
      milkdropCanHide: true,
      milkdropHidden: 3,
    });
    // Nothing that is not a name or a count is taken for one.
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, milkdrop_scene: 7, milkdrop_can_hide: "yes", milkdrop_hidden: -2.5 },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({
      milkdropScene: null,
      milkdropCanHide: false,
      milkdropHidden: 0,
    });
  });

  it("reads an uploaded pack's scene, its hidden ones and its settings, and none from a screen that does not say", () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    // A screen of before reported a pack's scene only when it had a next one.
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, visualizer_style: "pack:orbs", visualizer: true, pack_scene: "Blue" },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({
      packScene: "Blue",
      packSceneCanNext: true,
      packSceneCanHide: false,
      packScenesHidden: 0,
      packSettings: null,
    });
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: {
        queue_rev: 1,
        visualizer_style: "pack:orbs",
        visualizer: true,
        pack_scene: "Blue",
        pack_scene_can_next: false,
        pack_scene_can_hide: true,
        pack_scenes_hidden: 2,
        pack_settings: { pack: "orbs", revision: "r1", values: { count: 32 } },
      },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({
      packScene: "Blue",
      packSceneCanNext: false,
      packSceneCanHide: true,
      packScenesHidden: 2,
      packSettings: { pack: "orbs", revision: "r1", values: { count: 32 } },
    });
    receiveMusicRemoteMessage({
      from: "tv-1",
      kind: "state",
      data: { queue_rev: 1, pack_scenes_hidden: "3", pack_settings: { pack: 7, values: {} } },
    });
    expect(musicRemoteTarget()?.state).toMatchObject({ packScenesHidden: 0, packSettings: null });
  });

  it("sends the scene commands to the screen, and a screen's handler gets them as they are", async () => {
    setMusicRemoteListening(true);
    receiveMusicRemoteMessage(hello("tv-1"));
    setMusicRemoteTarget("tv-1");
    sent.length = 0;
    await sendMusicScreenCommand({ name: "milkdrop_next" });
    await sendMusicScreenCommand({ name: "milkdrop_hide" });
    await sendMusicScreenCommand({ name: "milkdrop_unhide_all" });
    expect(sent).toEqual(
      ["milkdrop_next", "milkdrop_hide", "milkdrop_unhide_all"].map((name) => ({
        from: MUSIC_REMOTE_CLIENT_ID,
        kind: "command",
        to: "tv-1",
        data: { name },
      })),
    );
    const onCommand = vi.fn();
    setMusicScreenHandler({ onDiscover: vi.fn(), onCommand });
    for (const message of sent as { data: unknown }[]) {
      receiveMusicRemoteMessage({ from: "phone-1", kind: "command", data: message.data });
    }
    expect(onCommand.mock.calls.map(([command]) => (command as { name: string }).name)).toEqual([
      "milkdrop_next",
      "milkdrop_hide",
      "milkdrop_unhide_all",
    ]);
  });

  it("goes through the styles in their order, around at the end, past the ones left out", () => {
    expect(nextMusicTvVisualizerStyle("bars")).toBe("ring");
    expect(MUSIC_TV_VISUALIZER_STYLES).toEqual([
      "bars",
      "ring",
      "waveform",
      "pulse",
      "particles",
      "aurora",
      "fluid",
      "particles_hd",
      "flythrough",
      "spectral_range",
      "pool",
      "physarum",
      "lyric_video",
      "milkdrop_calm",
      "milkdrop",
    ]);
    expect(nextMusicTvVisualizerStyle("particles")).toBe("aurora");
    expect(nextMusicTvVisualizerStyle("aurora")).toBe("fluid");
    expect(nextMusicTvVisualizerStyle("fluid")).toBe("particles_hd");
    expect(nextMusicTvVisualizerStyle("particles_hd")).toBe("flythrough");
    expect(nextMusicTvVisualizerStyle("flythrough")).toBe("spectral_range");
    expect(nextMusicTvVisualizerStyle("spectral_range")).toBe("pool");
    expect(nextMusicTvVisualizerStyle("pool")).toBe("physarum");
    expect(nextMusicTvVisualizerStyle("physarum")).toBe("lyric_video");
    // A screen whose graphics card is not for the full styles goes past them.
    const full = ["fluid", "particles_hd", "flythrough", "spectral_range", "pool", "physarum"];
    const light = MUSIC_TV_VISUALIZER_STYLES.filter((style) => !full.includes(style));
    expect(nextMusicTvVisualizerStyle("aurora", light)).toBe("lyric_video");
    expect(nextMusicTvVisualizerStyle("fluid", light)).toBe("lyric_video");
    expect(nextMusicTvVisualizerStyle("particles_hd", light)).toBe("lyric_video");
    expect(nextMusicTvVisualizerStyle("flythrough", light)).toBe("lyric_video");
    expect(nextMusicTvVisualizerStyle("physarum", light)).toBe("lyric_video");
    // A card without WebGPU goes from Fluid to Flythrough, and from Pool to the lyric video.
    const noWebGpu = MUSIC_TV_VISUALIZER_STYLES.filter(
      (style) => style !== "particles_hd" && style !== "physarum",
    );
    expect(nextMusicTvVisualizerStyle("fluid", noWebGpu)).toBe("flythrough");
    expect(nextMusicTvVisualizerStyle("pool", noWebGpu)).toBe("lyric_video");
    expect(nextMusicTvVisualizerStyle("lyric_video")).toBe("milkdrop_calm");
    expect(nextMusicTvVisualizerStyle("milkdrop_calm")).toBe("milkdrop");
    expect(nextMusicTvVisualizerStyle("milkdrop")).toBe("bars");
    const noMilkdrop = MUSIC_TV_VISUALIZER_STYLES.filter((style) => !style.startsWith("milkdrop"));
    expect(nextMusicTvVisualizerStyle("lyric_video", noMilkdrop)).toBe("bars");
    expect(nextMusicTvVisualizerStyle("milkdrop_calm", noMilkdrop)).toBe("bars");
    expect(nextMusicTvVisualizerStyle("milkdrop", noMilkdrop)).toBe("bars");
  });
});

describe("the television's settings", () => {
  afterEach(() => localStorage.removeItem("silo-music-tv-settings"));

  it("keeps bars for settings kept before there were styles, and for a style it does not know", () => {
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ visualizer: false }));
    expect(musicTvSettings()).toMatchObject({ visualizer: false, visualizerStyle: "bars" });
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ visualizerStyle: "lasers" }));
    expect(musicTvSettings().visualizerStyle).toBe("bars");
    setMusicTvSettings({ visualizerStyle: "waveform" });
    expect(musicTvSettings()).toMatchObject({ visualizer: true, visualizerStyle: "waveform" });
  });

  it("reads the Milkdrop kept before there were two as the wild one, and no lyrics over the picture until asked", () => {
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ visualizerStyle: "milkdrop" }));
    expect(musicTvSettings()).toMatchObject({ visualizerStyle: "milkdrop", lyricsOverlay: false });
    expect(MUSIC_TV_VISUALIZER_STYLE_LABELS.milkdrop).toBe(
      "web.music.tv.visualizerStyle.milkdropWild",
    );
    setMusicTvSettings({ lyricsOverlay: true });
    expect(musicTvSettings()).toMatchObject({ visualizerStyle: "milkdrop", lyricsOverlay: true });
  });

  it("leaves the graphics to be measured in settings kept before there was a choice, and keeps a choice", () => {
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ visualizerStyle: "fluid" }));
    expect(musicTvSettings()).toMatchObject({ visualizerStyle: "fluid", graphics: "auto" });
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ graphics: "ultra" }));
    expect(musicTvSettings().graphics).toBe("auto");
    setMusicTvSettings({ graphics: "full" });
    expect(musicTvSettings().graphics).toBe("full");
    setMusicTvSettings({ graphics: "light" });
    expect(musicTvSettings()).toMatchObject({ graphics: "light", visualizer: true });
    expect(MUSIC_TV_VISUALIZER_STYLE_LABELS.fluid).toBe("web.music.tv.visualizerStyle.fluid");
    localStorage.setItem(
      "silo-music-tv-settings",
      JSON.stringify({ visualizerStyle: "particles_hd" }),
    );
    expect(musicTvSettings().visualizerStyle).toBe("particles_hd");
    expect(MUSIC_TV_VISUALIZER_STYLE_LABELS.particles_hd).toBe(
      "web.music.tv.visualizerStyle.particlesHd",
    );
    expect(MUSIC_TV_VISUALIZER_STYLE_LABELS.flythrough).toBe(
      "web.music.tv.visualizerStyle.flythrough",
    );
  });
});

describe("the television's hidden scenes", () => {
  afterEach(() => localStorage.removeItem("silo-music-tv-settings"));

  it("has none in settings kept before there were any, and keeps the ones given with the rest", () => {
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ visualizerStyle: "milkdrop" }));
    expect(musicTvSettings().hiddenScenes).toEqual([]);
    setMusicTvSettings({ hiddenScenes: ["milkdrop:a", "milkdrop_calm:b"] });
    expect(musicTvSettings()).toMatchObject({
      visualizerStyle: "milkdrop",
      hiddenScenes: ["milkdrop:a", "milkdrop_calm:b"],
    });
    setMusicTvSettings({ lyricsOverlay: true });
    expect(musicTvSettings().hiddenScenes).toEqual(["milkdrop:a", "milkdrop_calm:b"]);
    setMusicTvSettings({ hiddenScenes: [] });
    expect(musicTvSettings()).toMatchObject({ lyricsOverlay: true, hiddenScenes: [] });
  });

  it("reads only names out of what is kept", () => {
    localStorage.setItem(
      "silo-music-tv-settings",
      JSON.stringify({ hiddenScenes: ["milkdrop:a", 3, null, "milkdrop:b"] }),
    );
    expect(musicTvSettings().hiddenScenes).toEqual(["milkdrop:a", "milkdrop:b"]);
    localStorage.setItem("silo-music-tv-settings", JSON.stringify({ hiddenScenes: "all" }));
    expect(musicTvSettings().hiddenScenes).toEqual([]);
  });
});

describe("guessMusicTvName", () => {
  it("names the televisions that say what they are", () => {
    expect(
      guessMusicTvName("Mozilla/5.0 (Linux; Android 11; SHIELD Android TV Build/RQ1A) Chrome/120"),
    ).toBe("Shield TV");
    expect(guessMusicTvName("Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36")).toBe(
      "Samsung TV",
    );
    expect(guessMusicTvName("Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36")).toBe("LG TV");
    expect(guessMusicTvName("Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36")).toBe("");
  });
});
