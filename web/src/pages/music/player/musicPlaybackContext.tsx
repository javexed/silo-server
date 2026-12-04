import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  getAccessToken,
  getAuthContextVersion,
  getDeviceHeaders,
  getProfileToken,
  refreshAuthentication,
} from "@/api/client";
import { loadErrorDescription } from "@/components/loadErrorDescription";
import { LocalErrorBoundary } from "@/components/LocalErrorBoundary";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT } from "@/i18n";
import { fetchMusicTracksById } from "@/hooks/queries/musicTracks";
import { fetchMusicRadio } from "@/lib/music/radio";
import {
  REMOTE_QUEUE_LIMIT,
  rememberMusicRemoteTracks,
  sendMusicScreenCommand,
  setMusicRemoteTarget,
  useMusicRemoteTarget,
  useMusicRemoteTracks,
  type MusicScreen,
  type MusicScreenCommand,
} from "@/lib/music/remote";
import { cutMusicRemoteQueue } from "@/lib/music/remoteQueue";
import type { MusicTrack } from "@/lib/music/tracks";
import { useAudiobookPlaybackController } from "@/pages/audiobooks/player/audiobookPlaybackContext";
import { PlayerConfigProvider, type PlayerConfig } from "@/player/context/PlayerConfigContext";
import { storage } from "@/utils/storage";
import type { MusicPlayerControls } from "./MusicPlayer";
import {
  currentTrack,
  EMPTY_MUSIC_QUEUE,
  musicQueueReducer,
  type MusicQueueState,
  type MusicQueueSource,
  type MusicRadioSeed,
} from "./musicQueue";
import { clearMusicQueue, loadMusicQueue, refreshMusicQueue } from "./musicQueueStore";

const MusicPlayer = lazy(() => import("./MusicPlayer"));
const MusicRemotePlayer = lazy(() => import("./MusicRemotePlayer"));

/** The root property the music bar publishes its height on, and the provider clears. */
export const MUSIC_BAR_HEIGHT_PROPERTY = "--music-bar-height";

export interface MusicPlaybackControllerValue {
  /** The track loaded in the player, playing or paused; null when nothing is queued. */
  currentTrack: MusicTrack | null;
  playing: boolean;
  isBackgroundBarVisible: boolean;
  /** Replace the queue with `tracks` and play from `startIndex`. */
  playTracks: (
    tracks: MusicTrack[],
    startIndex: number,
    options?: { shuffle?: boolean; source?: MusicQueueSource },
  ) => void;
  /** Add `tracks` to the end of the queue, or play them when nothing is queued. */
  addToQueue: (tracks: MusicTrack[]) => void;
  /**
   * Replace the queue with a radio: the seed track when there is one, then
   * tracks like the seed, extended for as long as it plays.
   */
  startRadio: (radio: MusicRadioStart) => void;
  togglePlay: () => void;
  stopPlayback: () => void;
  /** The queue this page plays; empty while it plays nothing, or controls a screen. */
  queue: MusicQueueState;
  /** The controls of the player that is up on this page; null without one. */
  player: MusicPlayerControls | null;
  /** The screen this page controls in place of playing itself; null when it plays itself. */
  remoteScreen: MusicScreen | null;
  /**
   * Play on a screen of the profile and control it from here, handing over
   * what plays here; or, with null, stop controlling it. The screen plays on.
   */
  playOnScreen: (screenId: string | null) => void;
  /**
   * Bring back the queue the profile left in this browser, standing where it
   * was, silent until played. Does nothing while something is queued.
   */
  restoreQueue: () => void;
}

/** What a radio is started from, and how the player names it. */
export interface MusicRadioStart {
  seed: MusicRadioSeed;
  /** The seed's name: the track's title, the album's or the artist's. */
  title: string;
  /** The page of the album or artist; the album's for a track. */
  href: string;
  /** The seed track itself, which plays first. */
  track?: MusicTrack;
  libraryId?: number;
}

const MusicPlaybackControllerContext = createContext<MusicPlaybackControllerValue | null>(null);

export function useMusicPlaybackController() {
  return useContext(MusicPlaybackControllerContext);
}

/**
 * Holds the music queue and mounts the player over every page while the queue
 * has tracks. Music and an audiobook never play together: starting one ends
 * the other.
 */
export function MusicPlaybackProvider({ children }: { children: ReactNode }) {
  const [queue, dispatch] = useReducer(musicQueueReducer, EMPTY_MUSIC_QUEUE);
  const [playing, setPlaying] = useState(false);
  const [controls, setControls] = useState<MusicPlayerControls | null>(null);
  const audiobookPlayback = useAudiobookPlaybackController();
  const { profile } = useCurrentProfile();
  const t = useT();
  const profileId = profile?.id ?? null;
  const track = currentTrack(queue);
  const active = track !== null;
  const playerConfig = useMemo<PlayerConfig>(
    () => ({
      apiBaseUrl: "/api/v2",
      getAccessToken: () => getAccessToken(),
      getProfileId: () => storage.get(storage.KEYS.PROFILE_ID),
      getProfileToken: () => getProfileToken(),
      getDeviceHeaders,
      refreshToken: refreshAuthentication,
      getAuthContext: getAuthContextVersion,
    }),
    [],
  );

  // The queue belongs to the profile that started it, and an audiobook that
  // starts takes over: either way the queue is dropped as soon as this
  // renders, before the player can play under another profile or over a book.
  const [queueProfileId, setQueueProfileId] = useState<string | null>(null);
  const audiobookActive = Boolean(audiobookPlayback?.activeRequest);
  if (queue.tracks.length > 0 && (queueProfileId !== profileId || audiobookActive)) {
    dispatch({ type: "clear" });
  }

  // Closing the player is the listener's: the kept queue goes with it. A
  // queue dropped for another profile or a book stays kept for its profile.
  const stopPlayback = useCallback(() => {
    clearMusicQueue(queueProfileId);
    dispatch({ type: "clear" });
  }, [queueProfileId]);

  const queued = queue.tracks.length > 0;
  const profileRef = useRef(profileId);
  useEffect(() => {
    profileRef.current = profileId;
  });
  const restoreQueue = useCallback(() => {
    if (queued || audiobookActive) return;
    const kept = loadMusicQueue(profileId);
    if (!kept) return;
    // The tracks as they are now: covers are signed for hours, and a file
    // may have gone. Unreachable, the queue comes back as it was kept.
    void fetchMusicTracksById(kept.queue.tracks.map((track) => track.contentId))
      .then(
        (tracks) =>
          refreshMusicQueue(kept.queue, new Map(tracks.map((track) => [track.contentId, track]))),
        () => kept.queue,
      )
      .then((restored) => {
        if (profileRef.current !== profileId) return;
        if (!restored) {
          clearMusicQueue(profileId);
          return;
        }
        setQueueProfileId(profileId);
        dispatch({ type: "restore", queue: restored, seconds: kept.seconds });
      });
  }, [audiobookActive, profileId, queued]);

  // While this page controls a screen, what is played here is played there.
  const remoteScreen = useMusicRemoteTarget();
  const remoteTracks = useMusicRemoteTracks();
  const remote = remoteScreen !== null;
  const remoteTrackId = remoteScreen?.state?.trackId ?? null;
  const remoteTrack = remoteTrackId ? (remoteTracks.get(remoteTrackId) ?? null) : null;
  const sendToScreen = useCallback(
    (command: MusicScreenCommand) => {
      sendMusicScreenCommand(command).catch((error: unknown) => {
        toast.error(t("web.music.remote.failed"), { description: loadErrorDescription(error) });
      });
    },
    [t],
  );

  const stopAudiobook = audiobookPlayback?.stopPlayback;
  const playTracks = useCallback(
    (
      tracks: MusicTrack[],
      startIndex: number,
      options?: { shuffle?: boolean; source?: MusicQueueSource },
    ) => {
      if (remote) {
        const cut = cutMusicRemoteQueue(tracks, startIndex);
        rememberMusicRemoteTracks(cut.tracks);
        sendToScreen({
          name: "play",
          track_ids: cut.tracks.map((entry) => entry.contentId),
          start_index: cut.startIndex,
          shuffle: options?.shuffle,
          source: options?.source ?? null,
        });
        return;
      }
      stopAudiobook?.();
      setQueueProfileId(profileId);
      dispatch({
        type: "load",
        tracks,
        startIndex,
        shuffle: options?.shuffle ?? false,
        source: options?.source,
      });
    },
    [profileId, remote, sendToScreen, stopAudiobook],
  );
  const addToQueue = useCallback(
    (tracks: MusicTrack[]) => {
      if (remote) {
        const added = tracks.slice(0, REMOTE_QUEUE_LIMIT);
        rememberMusicRemoteTracks(added);
        sendToScreen({ name: "add", track_ids: added.map((entry) => entry.contentId) });
        return;
      }
      stopAudiobook?.();
      setQueueProfileId(profileId);
      dispatch({ type: "append", tracks });
    },
    [profileId, remote, sendToScreen, stopAudiobook],
  );

  const startRadio = useCallback(
    (radio: MusicRadioStart) => {
      if (remote) {
        if (radio.track) rememberMusicRemoteTracks([radio.track]);
        sendToScreen({
          name: "radio",
          seed: radio.seed,
          title: radio.title,
          href: radio.href,
          track_id: radio.track?.contentId,
          library_id: radio.libraryId,
        });
        return;
      }
      const first = radio.track && radio.track.fileId > 0 ? [radio.track] : [];
      void fetchMusicRadio({
        seed: radio.seed,
        libraryId: radio.libraryId,
        queued: first.map((track) => track.contentId),
        skipped: [],
      }).then(
        (tracks) => {
          const queued = [...first, ...tracks];
          if (queued.length === 0) {
            toast.error(t("web.music.radio.empty"));
            return;
          }
          stopAudiobook?.();
          setQueueProfileId(profileId);
          dispatch({
            type: "load",
            tracks: queued,
            startIndex: 0,
            shuffle: false,
            source: { kind: "radio", title: radio.title, href: radio.href },
            radio: radio.seed,
          });
        },
        (error: unknown) => {
          toast.error(t("web.music.radio.failed"), { description: loadErrorDescription(error) });
        },
      );
    },
    [profileId, remote, sendToScreen, stopAudiobook, t],
  );

  const playOnScreen = useCallback(
    (screenId: string | null) => {
      setMusicRemoteTarget(screenId);
      if (!screenId || queue.tracks.length === 0) return;
      // What plays here goes on there, from where it is.
      const inOrder = queue.order.map((index) => queue.tracks[index]!);
      const cut = cutMusicRemoteQueue(inOrder, queue.position);
      rememberMusicRemoteTracks(cut.tracks);
      sendToScreen({
        name: "play",
        track_ids: cut.tracks.map((entry) => entry.contentId),
        start_index: cut.startIndex,
        source: queue.source,
        position: controls?.now().position ?? 0,
      });
      dispatch({ type: "clear" });
    },
    [controls, queue, sendToScreen],
  );

  // React.lazy keeps a failed chunk import failed, so the player can't start
  // again until the page reloads; say so instead of dropping the tap.
  const handlePlayerFailed = useCallback(() => {
    stopPlayback();
    toast.error(t("web.shell.errorBoundary.title"), {
      description: t("web.shell.errorBoundary.description"),
      action: {
        label: t("web.shell.errorBoundary.refresh"),
        onClick: () => window.location.reload(),
      },
    });
  }, [stopPlayback, t]);

  // The bar leaves its height on the root while the now-playing view covers
  // it; drop it once nothing is queued.
  useLayoutEffect(() => {
    if (active) return;
    document.documentElement.style.removeProperty(MUSIC_BAR_HEIGHT_PROPERTY);
  }, [active]);

  const togglePlay = useCallback(() => {
    if (remote) sendToScreen({ name: "toggle" });
    else controls?.togglePlay();
  }, [controls, remote, sendToScreen]);

  const value = useMemo<MusicPlaybackControllerValue>(
    () => ({
      currentTrack: remote ? remoteTrack : track,
      playing: remote ? Boolean(remoteScreen.state?.playing && remoteTrack) : active && playing,
      isBackgroundBarVisible: remote ? remoteTrack !== null : active,
      queue,
      player: controls,
      remoteScreen,
      playOnScreen,
      playTracks,
      addToQueue,
      startRadio,
      togglePlay,
      stopPlayback,
      restoreQueue,
    }),
    [
      active,
      addToQueue,
      controls,
      playOnScreen,
      playTracks,
      playing,
      queue,
      remote,
      remoteScreen,
      remoteTrack,
      restoreQueue,
      startRadio,
      stopPlayback,
      togglePlay,
      track,
    ],
  );

  return (
    <MusicPlaybackControllerContext.Provider value={value}>
      {children}
      {remote && (
        <LocalErrorBoundary onError={() => setMusicRemoteTarget(null)}>
          <Suspense fallback={null}>
            <MusicRemotePlayer screen={remoteScreen} />
          </Suspense>
        </LocalErrorBoundary>
      )}
      {active && !remote && (
        <PlayerConfigProvider config={playerConfig}>
          {/* The player renders over every page: if its chunk fails to load,
            end this playback and say so instead of taking the page down. */}
          <LocalErrorBoundary onError={handlePlayerFailed}>
            <Suspense fallback={null}>
              <MusicPlayer
                queue={queue}
                dispatch={dispatch}
                onClose={stopPlayback}
                onPlayingChange={setPlaying}
                onControlsChange={setControls}
                profileId={profileId}
              />
            </Suspense>
          </LocalErrorBoundary>
        </PlayerConfigProvider>
      )}
    </MusicPlaybackControllerContext.Provider>
  );
}
