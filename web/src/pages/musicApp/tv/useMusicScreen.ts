import { useEffect, useRef, useState } from "react";

import { fetchMusicTracksById } from "@/hooks/queries/musicTracks";
import { useMusicRemoteAvailable } from "@/hooks/queries/personSearch";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { prefersReducedMotion, usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { isMusicAutoplayOn, setMusicAutoplay, useMusicAutoplay } from "@/lib/music/radio";
import {
  MUSIC_REMOTE_PROTOCOL,
  SCREEN_REPORT_MS,
  sendMusicRemoteMessage,
  setMusicScreenHandler,
  type MusicScreenCommand,
} from "@/lib/music/remote";
import { musicScreenQueueOf, playCommandStart, screenQueuePosition } from "@/lib/music/remoteQueue";
import type { MusicTrack } from "@/lib/music/tracks";
import {
  isMusicTvNamedStyle,
  musicTvSettings,
  nextMusicTvVisualizerStyle,
  resetMusicTvPackSettings,
  setMusicTvPackSetting,
  setMusicTvSettings,
  useMusicTvSettings,
} from "@/lib/music/tvSettings";
import {
  adjustablePackSettings,
  hiddenScenesOfPack,
  isShippedPack,
  packOfStyle,
  packSettingsOfStyle,
  visualizerPackById,
  useVisualizerPackScene,
  visualizerPackScene,
  visualizerPackSceneCommand,
  withoutPackScenes,
} from "@/lib/music/visualizerPacks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { currentTrack } from "@/pages/music/player/musicQueue";
import {
  canVisualizeAudio,
  drawnVisualizerStyle,
  useVisualizerStyles,
  visualizerStyles,
} from "./visualizerSupport";

/** How long a handed-over queue's place in its track waits for the player to come up. */
const SEEK_WAIT_MS = 15_000;

/**
 * The tracks named, in the order named, and where to start: the ones the
 * server no longer shows are left out, and the start moves with them.
 */
async function tracksInOrder(
  ids: readonly string[],
  startIndex = 0,
): Promise<{ tracks: MusicTrack[]; start: number }> {
  const read = await fetchMusicTracksById(ids);
  const byId = new Map(read.map((track) => [track.contentId, track]));
  return playCommandStart(ids, startIndex, (id) => {
    const track = byId.get(id);
    return track && track.fileId > 0 ? track : null;
  });
}

/**
 * Whether a key was pressed on this page yet. A browser lets a page make
 * sound only after that, so a screen says so, and a remote can tell the
 * listener to press one.
 */
function useKeyWasPressed(): boolean {
  const [pressed, setPressed] = useState(() => navigator.userActivation?.hasBeenActive ?? false);
  useEffect(() => {
    if (pressed) return;
    const arm = () => setPressed(true);
    window.addEventListener("keydown", arm, { once: true });
    window.addEventListener("pointerdown", arm, { once: true });
    return () => {
      window.removeEventListener("keydown", arm);
      window.removeEventListener("pointerdown", arm);
    };
  }, [pressed]);
  return pressed;
}

/**
 * How this screen's ambient view draws the sound, for its reports: nothing
 * where there is no style to choose, as in a browser that cannot draw the
 * sound, and under reduced motion, where every style is the same still one.
 * The Milkdrop scene while one is on the screen, and how many are hidden,
 * as remotes have known them since before Milkdrop was a pack; another
 * pack's scene where it has a next one or can be hidden, and how many of
 * that pack's are hidden. The drawn pack's settings that a viewer may
 * change, with their values; a remote reads what they are from the list of
 * packs, by the pack's revision.
 */
function visualizerReport(): {
  visualizer_style?: string;
  visualizer_style_name?: string;
  pack_scene?: string;
  pack_scene_can_next?: boolean;
  pack_scene_can_hide?: boolean;
  pack_scenes_hidden?: number;
  pack_settings?: { pack: string; revision: string; values: Record<string, unknown> };
  visualizer?: boolean;
  lyrics_overlay: boolean;
  milkdrop_scene?: string;
  milkdrop_can_hide?: boolean;
  milkdrop_hidden?: number;
} {
  const settings = musicTvSettings();
  if (!canVisualizeAudio() || prefersReducedMotion()) {
    return { lyrics_overlay: settings.lyricsOverlay };
  }
  const style = drawnVisualizerStyle(settings.visualizerStyle, visualizerStyles());
  // A pack's style is named by the pack: another client need not know it.
  const pack = packOfStyle(style);
  const packName = isMusicTvNamedStyle(style) ? undefined : pack?.name;
  const shown = settings.visualizer ? visualizerPackScene() : null;
  const milkdrop = shown?.pack === MILKDROP ? shown : null;
  const packScene = milkdrop ? null : shown;
  const drawnPack = settings.visualizer ? pack : null;
  const adjustable = drawnPack ? adjustablePackSettings(drawnPack) : [];
  const values = drawnPack
    ? packSettingsOfStyle(drawnPack, style, settings.packSettings[drawnPack.id])
    : {};
  return {
    lyrics_overlay: settings.lyricsOverlay,
    visualizer_style: style,
    ...(packName ? { visualizer_style_name: packName } : {}),
    ...(packScene && (packScene.canNext || packScene.canHide !== null)
      ? {
          pack_scene: packScene.name,
          pack_scene_can_next: packScene.canNext,
          pack_scene_can_hide: packScene.canHide === true,
        }
      : {}),
    // A pack that ships keeps its keys bare, beside Milkdrop's: only an
    // uploaded pack's are its own to count.
    ...(drawnPack && !isShippedPack(drawnPack.id)
      ? { pack_scenes_hidden: hiddenScenesOfPack(drawnPack.id, settings.hiddenScenes).length }
      : {}),
    ...(drawnPack && adjustable.length > 0
      ? {
          pack_settings: {
            pack: drawnPack.id,
            revision: drawnPack.revision,
            values: Object.fromEntries(
              adjustable.map((setting) => [setting.key, values[setting.key]]),
            ),
          },
        }
      : {}),
    visualizer: settings.visualizer,
    ...(milkdrop
      ? { milkdrop_scene: milkdrop.name, milkdrop_can_hide: milkdrop.canHide === true }
      : {}),
    milkdrop_hidden: hiddenScenesOfPack(MILKDROP, settings.hiddenScenes).length,
  };
}

/** The pack of Milkdrop's two styles, whose scenes remotes have commands of their own for. */
const MILKDROP = "milkdrop";

/**
 * The uploaded pack the ambient view draws with, by the style chosen; null
 * with the visualizer off, and for a pack that ships, whose hidden scenes
 * are kept bare (Milkdrop's have commands of their own).
 */
function drawnUploadedPackId(): string | null {
  const settings = musicTvSettings();
  if (!settings.visualizer || !canVisualizeAudio()) return null;
  const id = packOfStyle(drawnVisualizerStyle(settings.visualizerStyle, visualizerStyles()))?.id;
  return id && !isShippedPack(id) ? id : null;
}

/** The remote's "next visualizer style": the visualizer on, and when it was on, its next style. */
function nextVisualizerStyle(): void {
  if (!canVisualizeAudio() || prefersReducedMotion()) return;
  const settings = musicTvSettings();
  if (!settings.visualizer) {
    setMusicTvSettings({ visualizer: true });
    return;
  }
  const styles = visualizerStyles();
  setMusicTvSettings({
    visualizerStyle: nextMusicTvVisualizerStyle(
      drawnVisualizerStyle(settings.visualizerStyle, styles),
      styles,
    ),
  });
}

/**
 * Makes this page a screen of the music remote while it is mounted: it says
 * it is there, reports what it plays, and does what the profile's other
 * music clients tell it. `name` is what they call it. `relayed` is false
 * where the server relays nothing for this profile (demo mode): the page is
 * then no screen.
 */
export function useMusicScreen(name: string): { ready: boolean; relayed: boolean } {
  const music = useMusicPlaybackController();
  const { profile } = useCurrentProfile();
  const profileId = profile?.id ?? null;
  const autoplay = useMusicAutoplay(profileId);
  const ready = useKeyWasPressed();
  // A server that does not relay for this profile (a demo) hears no screen.
  const relayed = useMusicRemoteAvailable();
  const { visualizer, visualizerStyle, lyricsOverlay, hiddenScenes, packSettings } =
    useMusicTvSettings();
  const packScene = useVisualizerPackScene();
  const styles = useVisualizerStyles();
  const reducedMotion = usePrefersReducedMotion();

  // The newest of everything, for the handlers and timers below.
  const latest = useRef({ music, name, ready, profileId });
  useEffect(() => {
    latest.current = { music, name, ready, profileId };
  });
  // Counts the queue's changes, as the reports see them; a report carries
  // the queue when it has one the remotes have not been sent.
  const queue = music?.queue;
  const queueRev = useRef(0);
  const sentRev = useRef(-1);
  const countedQueue = useRef(queue);
  const pendingSeek = useRef<{ trackId: string; position: number; until: number } | null>(null);

  const report = useRef((_kind: "hello" | "state", _withQueue: boolean) => {});
  useEffect(() => {
    report.current = (kind, withQueue) => {
      const {
        music: now,
        name: screenName,
        ready: isReady,
        profileId: profileNow,
      } = latest.current;
      if (!now) return;
      if (countedQueue.current !== now.queue) {
        countedQueue.current = now.queue;
        queueRev.current += 1;
      }
      const moment = now.player?.now();
      const track = currentTrack(now.queue);
      const sendQueue = withQueue || sentRev.current !== queueRev.current;
      if (sendQueue) sentRev.current = queueRev.current;
      void sendMusicRemoteMessage({
        kind,
        data: {
          protocol: MUSIC_REMOTE_PROTOCOL,
          name: screenName,
          ready: isReady,
          playing: Boolean(moment?.playing && track),
          position: moment?.position ?? 0,
          duration: moment?.duration || track?.durationSeconds || 0,
          volume: moment?.volume ?? 1,
          muted: moment?.muted ?? false,
          autoplay: isMusicAutoplayOn(profileNow),
          track_id: track?.contentId ?? null,
          ...visualizerReport(),
          queue_rev: queueRev.current,
          ...(sendQueue ? { queue: musicScreenQueueOf(now.queue) } : {}),
        },
      }).catch(() => {
        // The next report says it again.
      });
    };
  });

  // Here, and gone.
  useEffect(() => {
    if (!relayed) return;
    report.current("hello", true);
    const beat = window.setInterval(() => report.current("state", false), SCREEN_REPORT_MS);
    const bye = () => void sendMusicRemoteMessage({ kind: "bye" }).catch(() => {});
    window.addEventListener("pagehide", bye);
    return () => {
      window.clearInterval(beat);
      window.removeEventListener("pagehide", bye);
      bye();
    };
  }, [relayed]);

  // What changed is reported at once: the track, playing or paused, the
  // queue, the name, the visualizer and its scene, and that a key was pressed.
  const trackId = music?.currentTrack?.contentId ?? null;
  const playing = music?.playing ?? false;
  useEffect(() => {
    if (!relayed) return;
    // Let the player take the change in before it is asked about it.
    const soon = window.setTimeout(() => report.current("state", false), 150);
    return () => window.clearTimeout(soon);
  }, [
    autoplay,
    hiddenScenes,
    lyricsOverlay,
    name,
    packScene,
    packSettings,
    playing,
    queue,
    ready,
    reducedMotion,
    relayed,
    styles,
    trackId,
    visualizer,
    visualizerStyle,
  ]);

  // A queue handed over starts where the remote was in its track. The seek
  // waits until the track is playing here: one made while its stream is
  // still being set up would be lost with that setup.
  useEffect(() => {
    const id = window.setInterval(() => {
      const seek = pendingSeek.current;
      if (!seek) return;
      const now = latest.current.music;
      if (Date.now() > seek.until) {
        pendingSeek.current = null;
        return;
      }
      const moment = now?.player?.now();
      if (
        now?.currentTrack?.contentId !== seek.trackId ||
        !moment?.playing ||
        moment.position < 0.2
      ) {
        return;
      }
      pendingSeek.current = null;
      now.player?.seekTo(seek.position);
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const run = (command: MusicScreenCommand) => {
      const { music: now, profileId: profileNow } = latest.current;
      if (!now) return;
      const controls = now.player;
      switch (command.name) {
        case "play":
          void tracksInOrder(command.track_ids, command.start_index).then(({ tracks, start }) => {
            if (tracks.length === 0) return;
            if (command.position && command.position > 1) {
              pendingSeek.current = {
                trackId: tracks[start]!.contentId,
                position: command.position,
                until: Date.now() + SEEK_WAIT_MS,
              };
            }
            latest.current.music?.playTracks(tracks, start, {
              shuffle: command.shuffle,
              source: command.source ?? undefined,
            });
          });
          return;
        case "add":
          void tracksInOrder(command.track_ids).then(({ tracks }) => {
            if (tracks.length > 0) latest.current.music?.addToQueue(tracks);
          });
          return;
        case "radio":
          void (
            command.track_id ? tracksInOrder([command.track_id]) : Promise.resolve({ tracks: [] })
          ).then(({ tracks }) =>
            latest.current.music?.startRadio({
              seed: command.seed,
              title: command.title,
              href: command.href,
              track: tracks[0],
              libraryId: command.library_id,
            }),
          );
          return;
        case "toggle":
          controls?.togglePlay();
          return;
        case "resume":
          controls?.play();
          return;
        case "pause":
          controls?.pause();
          return;
        case "next":
          controls?.next();
          return;
        case "previous":
          controls?.previous();
          return;
        case "seek":
          controls?.seekTo(command.position);
          return;
        case "volume":
          controls?.setVolume(Math.min(1, Math.max(0, command.volume)));
          if (command.muted !== undefined) controls?.setMuted(command.muted);
          return;
        case "jump":
        case "remove": {
          // The remote saw a picture of this queue that may be older than it.
          const at = screenQueuePosition(now.queue, command.position, command.track_id);
          if (at === null) return;
          if (command.name === "jump") controls?.jump(at);
          else controls?.remove(at);
          return;
        }
        case "shuffle":
          controls?.toggleShuffle();
          return;
        case "repeat":
          controls?.cycleRepeat();
          return;
        case "autoplay":
          setMusicAutoplay(profileNow, command.on);
          return;
        case "stop":
          now.stopPlayback();
          return;
        case "visualizer_style":
          nextVisualizerStyle();
          return;
        case "lyrics_overlay":
          setMusicTvSettings({ lyricsOverlay: command.on === true });
          return;
        case "milkdrop_next":
          if (visualizerPackScene()?.pack === MILKDROP) visualizerPackSceneCommand("next");
          return;
        case "milkdrop_hide":
          if (visualizerPackScene()?.pack === MILKDROP) visualizerPackSceneCommand("hide");
          return;
        case "pack_scene_next":
          visualizerPackSceneCommand("next");
          return;
        case "pack_scene_hide":
          // The pack's own rule holds: a scene it does not let be hidden stays.
          visualizerPackSceneCommand("hide");
          return;
        case "pack_scene_unhide_all": {
          const drawn = drawnUploadedPackId();
          if (drawn !== null) {
            setMusicTvSettings({
              hiddenScenes: withoutPackScenes(drawn, musicTvSettings().hiddenScenes),
            });
          }
          return;
        }
        case "pack_setting": {
          // Checked against the pack's manifest here, as the screen's own controls are.
          const pack = typeof command.pack === "string" ? visualizerPackById(command.pack) : null;
          if (pack && typeof command.key === "string") {
            setMusicTvPackSetting(pack, command.key, command.value);
          }
          return;
        }
        case "pack_settings_reset":
          if (typeof command.pack === "string" && visualizerPackById(command.pack)) {
            resetMusicTvPackSettings(command.pack);
          }
          return;
        case "milkdrop_unhide_all":
          setMusicTvSettings({
            hiddenScenes: withoutPackScenes(MILKDROP, musicTvSettings().hiddenScenes),
          });
          return;
      }
    };
    setMusicScreenHandler({
      onDiscover: () => report.current("hello", true),
      onCommand: (command) => {
        run(command);
        // What it did shows in the report that the change itself sets off;
        // one more covers a command that changed only the place in the track.
        window.setTimeout(() => report.current("state", false), 400);
      },
    });
    return () => setMusicScreenHandler(null);
  }, []);

  return { ready, relayed };
}
