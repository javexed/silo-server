import { useEffect, useMemo, useState } from "react";

import MusicLyrics from "@/components/music/MusicLyrics";
import { MusicHrefContext } from "@/components/music/musicHref";
import { useMusicTrackLyrics } from "@/hooks/queries/musicLyrics";
import { fetchMusicTracksById } from "@/hooks/queries/musicTracks";
import { useListedVisualizerPack } from "@/hooks/queries/musicVisualizerPacks";
import { toMusicAppHref } from "@/lib/music/app";
import {
  expectMusicScreenState,
  musicScreenPosition,
  rememberMusicRemoteTracks,
  sendMusicScreenCommand,
  setMusicRemoteTarget,
  useMusicRemoteTracks,
  type MusicScreen,
  type MusicScreenCommand,
} from "@/lib/music/remote";
import { musicQueueOfScreen } from "@/lib/music/remoteQueue";
import { adjustablePackSettings, packSettingsOfStyle } from "@/lib/music/visualizerPacks";
import { MusicMiniBar } from "./MusicMiniBar";
import { currentTrack, hasNextTrack, type MusicQueueControls } from "./musicQueue";
import { NowPlaying } from "./NowPlaying";
import { useMusicKeyboardShortcuts } from "./useMusicKeyboardShortcuts";
import type { MusicPlayback } from "./useMusicPlayback";

/** How often the place in the track is drawn between a screen's reports. */
const TICK_MS = 500;

function send(command: MusicScreenCommand) {
  void sendMusicScreenCommand(command).catch(() => {
    // The screen's next report shows what it did, or that it did nothing.
  });
}

/**
 * The player of a page that controls a screen: the same bar and now-playing
 * view, showing what the screen reports and sending it what their buttons
 * say. No sound is made here.
 */
export default function MusicRemotePlayer({ screen }: { screen: MusicScreen }) {
  const state = screen.state;
  const known = useMusicRemoteTracks();
  const reported = state?.queue ?? null;

  // Read the tracks of the screen's queue that this page has not seen.
  const missing = useMemo(
    () => (reported?.ids ?? []).filter((id) => !known.has(id)),
    [known, reported],
  );
  const missingKey = missing.join(",");
  useEffect(() => {
    if (missingKey === "") return;
    let stale = false;
    void fetchMusicTracksById(missingKey.split(",")).then(
      (tracks) => {
        if (!stale) rememberMusicRemoteTracks(tracks);
      },
      () => {
        // The next report asks again.
      },
    );
    return () => {
      stale = true;
    };
  }, [missingKey]);

  const pictured = useMemo(
    () => (reported ? musicQueueOfScreen(reported, known) : null),
    [known, reported],
  );
  const queue = pictured?.queue ?? null;
  const track = queue ? currentTrack(queue) : null;

  // The place in the track runs on this page's clock between reports.
  const [, setTick] = useState(0);
  const playing = Boolean(state?.playing);
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  const [mode, setMode] = useState<"mini" | "now-playing">("mini");
  const lyrics = useMusicTrackLyrics(track?.contentId).data;

  const position = state ? musicScreenPosition(state) : 0;
  const seekTo = (seconds: number) => {
    const target = Math.max(0, seconds);
    expectMusicScreenState({ position: target, receivedAt: Date.now() });
    send({ name: "seek", position: target });
  };
  const setPlaying = (next: boolean) => {
    expectMusicScreenState({ playing: next, position, receivedAt: Date.now() });
    send({ name: next ? "resume" : "pause" });
  };
  const playback: MusicPlayback = {
    streamUrl: "",
    loading: false,
    playing,
    currentTime: position,
    duration: state?.duration || track?.durationSeconds || 0,
    buffered: null,
    volume: state?.volume ?? 1,
    muted: state?.muted ?? false,
    togglePlay: () => setPlaying(!playing),
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    seekTo,
    skip: (delta) => seekTo(position + delta),
    next: () => send({ name: "next" }),
    previous: () => send({ name: "previous" }),
    setVolume: (volume) => {
      expectMusicScreenState({ volume });
      send({ name: "volume", volume });
    },
    setMuted: (muted) => {
      expectMusicScreenState({ muted });
      send({ name: "volume", volume: state?.volume ?? 1, muted });
    },
  };
  // The player's own keys, sent to the screen.
  useMusicKeyboardShortcuts({
    playback,
    expanded: mode === "now-playing",
    onToggleExpanded: () => setMode((m) => (m === "mini" ? "now-playing" : "mini")),
    onCollapse: () => setMode("mini"),
  });

  // What the drawn pack's settings are, from the list of packs, while the view that shows them is open.
  const packSettings = state?.packSettings ?? null;
  const settingsPack = useListedVisualizerPack(
    mode === "now-playing" ? (packSettings?.pack ?? null) : null,
    packSettings?.revision ?? null,
  );

  if (!state || !pictured || !queue || !track) return null;

  // A row of this picture is named by its place in the screen's own play
  // order, and by its track in case that order changed meanwhile.
  const atScreen = (name: "jump" | "remove", at: number) => {
    const position = pictured.screenPositions[at];
    const entry = queue.tracks[queue.order[at] ?? -1];
    if (position === undefined || !entry) return;
    send({ name, position, track_id: entry.contentId });
  };
  const queueControls: MusicQueueControls = {
    state: queue,
    hasNext: hasNextTrack(queue),
    jump: (at) => atScreen("jump", at),
    toggleShuffle: () => send({ name: "shuffle" }),
    cycleRepeat: () => send({ name: "repeat" }),
    remove: (at) => atScreen("remove", at),
  };
  // Closing the bar stops controlling the screen; the screen plays on.
  const release = () => setMusicRemoteTarget(null);

  return (
    <MusicHrefContext.Provider value={toMusicAppHref}>
      {mode === "mini" ? (
        <MusicMiniBar
          track={track}
          playback={playback}
          queue={queueControls}
          onClose={release}
          onExpand={() => setMode("now-playing")}
          screenName={screen.name}
        />
      ) : (
        <NowPlaying
          track={track}
          playback={playback}
          queue={queueControls}
          autoplay={state.autoplay}
          onAutoplayChange={(on) => {
            expectMusicScreenState({ autoplay: on });
            send({ name: "autoplay", on });
          }}
          onCollapse={() => setMode("mini")}
          screenName={screen.name}
          visualizer={
            state.visualizerStyle
              ? {
                  style: state.visualizerStyle,
                  name: state.visualizerStyleName,
                  on: state.visualizer,
                  onNextStyle: () => send({ name: "visualizer_style" }),
                }
              : undefined
          }
          lyricsOverlay={
            state.lyricsOverlay !== null
              ? {
                  on: state.lyricsOverlay,
                  onToggle: () => send({ name: "lyrics_overlay", on: !state.lyricsOverlay }),
                }
              : undefined
          }
          packSettings={
            state.visualizer && packSettings && settingsPack
              ? {
                  settings: adjustablePackSettings(settingsPack),
                  values: packSettingsOfStyle(
                    settingsPack,
                    state.visualizerStyle ?? "",
                    packSettings.values,
                  ),
                  onChange: (key, value) => {
                    expectMusicScreenState({
                      packSettings: {
                        ...packSettings,
                        values: { ...packSettings.values, [key]: value },
                      },
                    });
                    send({ name: "pack_setting", pack: packSettings.pack, key, value });
                  },
                  onReset: () => {
                    expectMusicScreenState({
                      packSettings: { ...packSettings, values: {} },
                    });
                    send({ name: "pack_settings_reset", pack: packSettings.pack });
                  },
                }
              : undefined
          }
          scenes={
            // Milkdrop's two styles, and any it gets later.
            state.visualizer && state.visualizerStyle?.startsWith("milkdrop")
              ? {
                  showing: state.milkdropScene !== null,
                  canHide: state.milkdropCanHide,
                  hidden: state.milkdropHidden,
                  onNext: () => send({ name: "milkdrop_next" }),
                  onHide: () => send({ name: "milkdrop_hide" }),
                  onShowHidden: () => send({ name: "milkdrop_unhide_all" }),
                }
              : state.visualizer && (state.packScene !== null || state.packScenesHidden > 0)
                ? {
                    // Another visualizer pack's scenes, hidden on the screen by the keys it gives them.
                    showing: state.packScene !== null,
                    canNext: state.packSceneCanNext,
                    canHide: state.packSceneCanHide,
                    hidden: state.packScenesHidden,
                    onNext: () => send({ name: "pack_scene_next" }),
                    onHide: () => send({ name: "pack_scene_hide" }),
                    onShowHidden: () => send({ name: "pack_scene_unhide_all" }),
                  }
                : undefined
          }
          lyrics={
            lyrics && lyrics.lines.length > 0 ? (
              <MusicLyrics
                lyrics={lyrics}
                currentTime={position}
                onSeek={seekTo}
                className="max-h-[60vh] px-1 lg:max-h-[min(62vh,38rem)]"
                lineClassName="text-base sm:text-lg"
              />
            ) : undefined
          }
        />
      )}
    </MusicHrefContext.Provider>
  );
}
