import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import type { MusicTrack } from "@/lib/music/tracks";
import { mediaElementReleased } from "@/player/bandwidth-probe";
import {
  buildClientCapabilitiesV3,
  buildClientPlaybackContextV3,
} from "@/player/client-context-v3";
import { getPersistedVolume, persistVolume } from "@/player/components/VolumeControl";
import { usePlayerConfig } from "@/player/context/PlayerConfigContext";
import { useCodecDetection } from "@/player/hooks/useCodecDetection";
import {
  MAX_ATTEMPT_COUNT_V3,
  MAX_ATTEMPTED_PLAN_KEYS_V3,
  type FailureV3,
} from "@/player/protocol-v3";
import { sendSessionProgress, stopSequencedSession } from "@/player/session-mutations";
import {
  recoverTrackSession,
  StartRefused,
  startTrackSession,
  type MusicSessionClient,
  type PreparedSession,
  type TrackSession,
} from "./musicSession";
import { useMusicRemoteCommands } from "./useMusicRemoteCommands";

const REPORT_INTERVAL_MS = 10_000;
/** How long before a track ends the session of the track after it is started. */
export const PRESTART_SECONDS = 10;
/**
 * How long a session started ahead stays worth taking. One left waiting longer
 * (the listener paused in the track's last seconds) may have been retired by
 * the server, so the track starts a new one instead.
 */
const PREPARED_MAX_AGE_MS = 60_000;
/** Previous starts the track over once it has played this long. */
const RESTART_THRESHOLD_SECONDS = 3;

export interface UseMusicPlaybackOptions {
  /** The audio element the player renders with `streamUrl` as its source. */
  audioRef: RefObject<HTMLAudioElement | null>;
  /** The track to play; null while the queue is empty. */
  track: MusicTrack | null;
  /** Changes each time a track is started, also when it is the same track again. */
  startCount: number;
  /** The track that plays once this one finishes by itself, if any. */
  trackAfterFinish: MusicTrack | null;
  /** The track played to its end; the queue moves on, or stays when nothing follows. */
  onFinished: () => void;
  onNext: () => void;
  onPrevious: () => void;
  /** Play was pressed after the queue ran out, or after a start failed. */
  onRestart: () => void;
  /** The server stopped playback. */
  onStopRequested: () => void;
  /**
   * The queue was brought back from the last visit at this start: stand at
   * `seconds` into the track without a session until the listener plays.
   */
  restored?: { startCount: number; seconds: number };
}

export interface MusicPlayback {
  streamUrl: string;
  /** A session is being started for the track. */
  loading: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  buffered: TimeRanges | null;
  volume: number;
  muted: boolean;
  togglePlay: () => void;
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  skip: (delta: number) => void;
  next: () => void;
  previous: () => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
}

function safeNumber(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function offsetRanges(ranges: TimeRanges, offset: number): TimeRanges {
  if (offset === 0) return ranges;
  return {
    length: ranges.length,
    start: (index: number) => ranges.start(index) + offset,
    end: (index: number) => ranges.end(index) + offset,
  } as TimeRanges;
}

/**
 * Plays the queue's current track on one audio element. Each play of a track
 * is its own playback session: started when the track becomes current, or a
 * few seconds before the track ahead of it ends so its stream is ready, and
 * stopped when the track ends or is skipped. The stop carries the last reported
 * position, from which the server records the play; it keeps no resume
 * position for a track, so none appears in Continue Listening.
 */
export function useMusicPlayback({
  audioRef,
  track,
  startCount,
  trackAfterFinish,
  onFinished,
  onNext,
  onPrevious,
  onRestart,
  onStopRequested,
  restored,
}: UseMusicPlaybackOptions): MusicPlayback {
  const config = usePlayerConfig();
  // The probe the video and audiobook players use; its audio codecs are
  // tested against `audio/mp4` too, so an audio-only source is described as
  // it is.
  const capabilityProbe = useCodecDetection();
  const capabilitiesSettled = capabilityProbe.settled;
  const client = useMemo<MusicSessionClient>(
    () => ({
      clientCapabilities: buildClientCapabilitiesV3(capabilityProbe),
      clientPlaybackContext: buildClientPlaybackContextV3(capabilityProbe),
    }),
    [capabilityProbe],
  );

  const [session, setSession] = useState<TrackSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [buffered, setBuffered] = useState<TimeRanges | null>(null);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => getPersistedVolume().volume);
  const [muted, setMutedState] = useState(() => getPersistedVolume().muted);
  // A seek the stream cannot make starts the track's session again at the target.
  const [seekRestart, setSeekRestart] = useState(0);

  const sessionRef = useRef<TrackSession | null>(null);
  const preparedRef = useRef<PreparedSession | null>(null);
  const pendingStopRef = useRef<Promise<void> | null>(null);
  const currentTimeRef = useRef(0);
  const startPositionRef = useRef(0);
  // Whether the listener wants sound: true until they pause. A track that
  // loads plays only while it is, so a pause survives a track change that was
  // not theirs and a seek that reloads the stream.
  // A queue brought back stands silent; read once, when the player mounts.
  const restoredRef = useRef(restored ?? null);
  const wantPlayingRef = useRef(!restored);
  const [wantsPlaying, setWantsPlaying] = useState(!restored);
  const setWant = useCallback((want: boolean) => {
    wantPlayingRef.current = want;
    setWantsPlaying(want);
  }, []);
  const startedCountRef = useRef(startCount);
  // Set when the track stopped with nothing to follow it, or failed to start:
  // the element holds no playable source, and Play starts the track again.
  const idleRef = useRef(false);
  const attemptedPlanKeysRef = useRef<string[]>([]);
  const attemptCountRef = useRef(1);
  const replanInFlightPlanKeyRef = useRef<string | null>(null);
  const failedPlanKeyRef = useRef<string | null>(null);

  const callbacksRef = useRef({ onFinished, onNext, onPrevious, onRestart, onStopRequested });
  const trackAfterFinishRef = useRef(trackAfterFinish);
  useEffect(() => {
    callbacksRef.current = { onFinished, onNext, onPrevious, onRestart, onStopRequested };
    trackAfterFinishRef.current = trackAfterFinish;
  });

  const duration = track?.durationSeconds || mediaDuration;
  const durationRef = useRef(duration);
  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  const setPosition = useCallback((seconds: number) => {
    const next = safeNumber(seconds);
    currentTimeRef.current = next;
    setCurrentTime(next);
  }, []);

  // The next start waits on the last stop, so an account at its stream limit
  // is not refused the capacity the old session still holds.
  const stopSession = useCallback(
    (sessionId: string, keepalive = false) => {
      const stopping = stopSequencedSession(config, sessionId, keepalive).catch(() => {
        // Best effort: the server retires a session that stops reporting.
      });
      pendingStopRef.current = stopping;
      void stopping.finally(() => {
        if (pendingStopRef.current === stopping) pendingStopRef.current = null;
      });
    },
    [config],
  );

  const reportSession = useCallback(
    (isPaused: boolean, keepalive = false) => {
      const current = sessionRef.current;
      if (!current) return;
      sendSessionProgress(
        config,
        current.sessionId,
        { position: currentTimeRef.current, is_paused: isPaused },
        keepalive,
      ).catch(() => {
        // Progress is best effort and must not interrupt playback.
      });
    },
    [config],
  );

  const startSession = useCallback(
    (fileId: number, position: number) => startTrackSession(config, client, fileId, position),
    [client, config],
  );

  const discardPrepared = useCallback(() => {
    const prepared = preparedRef.current;
    if (!prepared) return;
    preparedRef.current = null;
    void prepared.session.then((unused) => {
      if (unused) stopSession(unused.sessionId, true);
    });
  }, [stopSession]);

  const adoptSession = useCallback((next: TrackSession) => {
    sessionRef.current = next;
    failedPlanKeyRef.current = null;
    idleRef.current = false;
    setSession(next);
  }, []);

  // Start the current track's session, or take the one started ahead of it.
  useEffect(() => {
    if (!track || !capabilitiesSettled) return;
    if (restoredRef.current?.startCount === startCount) {
      // Brought back from the last visit: no session, and so no stream slot
      // held, until Play or a seek starts the track where it stood.
      startPositionRef.current = restoredRef.current.seconds;
      idleRef.current = true;
      setPosition(restoredRef.current.seconds);
      return;
    }
    // A new start is the listener's (a track picked, Next, a queue loaded) or
    // follows a track that played out: either way the track plays, also after
    // a pause or in a queue brought back silent. A seek that reloads the
    // stream is the same start, and keeps a pause.
    if (startedCountRef.current !== startCount) {
      startedCountRef.current = startCount;
      setWant(true);
    }

    let canceled = false;
    let started: TrackSession | null = null;
    const position = startPositionRef.current;
    startPositionRef.current = 0;
    attemptedPlanKeysRef.current = [];
    attemptCountRef.current = 1;
    replanInFlightPlanKeyRef.current = null;
    failedPlanKeyRef.current = null;
    idleRef.current = false;
    sessionRef.current = null;
    setSession(null);
    setBuffered(null);
    setMediaDuration(0);
    setPosition(position);
    setLoading(true);

    // The element keeps playing its old stream until it is given a new one.
    audioRef.current?.pause();

    const prepared = preparedRef.current;
    const taken =
      prepared &&
      prepared.fileId === track.fileId &&
      position === 0 &&
      Date.now() - prepared.startedAt < PREPARED_MAX_AGE_MS
        ? prepared
        : null;
    if (taken) preparedRef.current = null;
    else if (prepared?.fileId === track.fileId) discardPrepared();

    (async () => {
      let next = taken ? await taken.session : null;
      if (!next) {
        if (canceled) return;
        if (pendingStopRef.current) await pendingStopRef.current;
        if (canceled) return;
        next = await startSession(track.fileId, position);
      }
      if (canceled) {
        stopSession(next.sessionId, true);
        return;
      }
      started = next;
      adoptSession(next);
    })()
      .catch((err: unknown) => {
        if (canceled) return;
        console.error("music playback session failed", err);
        if (err instanceof StartRefused) {
          toast.error(err.title, { description: err.message });
        } else {
          toast.error(err instanceof Error ? err.message : t("web.music.player.startFailed"));
        }
        idleRef.current = true;
        setPlaying(false);
      })
      .finally(() => {
        if (!canceled) setLoading(false);
      });

    return () => {
      canceled = true;
      if (started) {
        if (sessionRef.current === started) {
          reportSession(true, true);
          sessionRef.current = null;
        }
        stopSession(started.sessionId, true);
      }
    };
  }, [
    adoptSession,
    audioRef,
    capabilitiesSettled,
    discardPrepared,
    reportSession,
    seekRestart,
    setPosition,
    setWant,
    startCount,
    startSession,
    stopSession,
    track,
  ]);

  // A session started ahead for a track that no longer follows (the queue was
  // shuffled, or another track was picked) is not going to be played.
  const followingFileId = trackAfterFinish?.fileId;
  useEffect(() => {
    if (preparedRef.current && preparedRef.current.fileId !== followingFileId) discardPrepared();
  }, [discardPrepared, followingFileId]);
  useEffect(() => discardPrepared, [discardPrepared]);

  // A closed tab, a reload or a navigation away never unmounts the player, so
  // the stops go out from pagehide, as the video player's does. A page kept in
  // the back-forward cache can come back playing, so its sessions stay.
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      for (const leaving of [sessionRef.current, preparedRef.current?.started]) {
        if (leaving) {
          void stopSequencedSession(config, leaving.sessionId, true, true).catch(() => {});
        }
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [config]);

  const recoverFromPlanFailure = useCallback(
    async (failure: FailureV3) => {
      const current = sessionRef.current;
      if (!current || replanInFlightPlanKeyRef.current) return;
      const expectedPlanKey = current.plan.plan_attempt_key;
      if (failedPlanKeyRef.current === expectedPlanKey) return;
      if (attemptCountRef.current > MAX_ATTEMPT_COUNT_V3) {
        toast.error(t("web.music.player.playbackFailed"), {
          description: t("web.music.player.playbackFailedDetail"),
        });
        return;
      }

      const attemptedPlanKeys = [...attemptedPlanKeysRef.current, expectedPlanKey].slice(
        -MAX_ATTEMPTED_PLAN_KEYS_V3,
      );
      const attemptCount = attemptCountRef.current;
      failedPlanKeyRef.current = expectedPlanKey;
      replanInFlightPlanKeyRef.current = expectedPlanKey;

      try {
        const recovered = await recoverTrackSession(config, client, current, {
          failure,
          positionSeconds: currentTimeRef.current,
          attemptedPlanKeys,
          attemptCount,
        });
        if (sessionRef.current !== current) return;
        attemptedPlanKeysRef.current = attemptedPlanKeys;
        attemptCountRef.current = Math.min(attemptCount + 1, MAX_ATTEMPT_COUNT_V3 + 1);
        setBuffered(null);
        adoptSession(recovered);
      } catch (err) {
        if (err instanceof StartRefused) {
          // The server answered, with no other way to play the track.
          if (sessionRef.current === current) {
            attemptedPlanKeysRef.current = attemptedPlanKeys;
            attemptCountRef.current = Math.min(attemptCount + 1, MAX_ATTEMPT_COUNT_V3 + 1);
            toast.error(err.title, { description: err.message });
          }
          return;
        }
        if (sessionRef.current === current && failedPlanKeyRef.current === expectedPlanKey) {
          failedPlanKeyRef.current = null;
        }
        console.error("music playback recovery failed", err);
        toast.error(err instanceof Error ? err.message : t("web.music.player.recoveryFailed"));
      } finally {
        if (replanInFlightPlanKeyRef.current === expectedPlanKey) {
          replanInFlightPlanKeyRef.current = null;
        }
      }
    },
    [adoptSession, client, config],
  );

  // Follow the audio element while a session's stream is loaded in it.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !session) return;
    const { timeline } = session.plan;
    const offset = Number.isFinite(timeline.timeline_offset_seconds)
      ? timeline.timeline_offset_seconds
      : 0;
    const position = () => offset + safeNumber(audio.currentTime);

    const onTimeUpdate = () => {
      setPosition(position());
      const following = trackAfterFinishRef.current;
      if (!following || preparedRef.current || audio.paused) return;
      const total = durationRef.current || safeNumber(audio.duration) + offset;
      if (total <= 0 || total - position() > PRESTART_SECONDS) return;
      // Start the following track's session while this one plays out. A
      // refusal (an account at its stream limit, say) is not an error here:
      // the track starts the usual way once this one has ended.
      const prepared: PreparedSession = {
        fileId: following.fileId,
        startedAt: Date.now(),
        session: startSession(following.fileId, 0).catch(() => null),
      };
      void prepared.session.then((ready) => {
        if (ready) prepared.started = ready;
      });
      preparedRef.current = prepared;
    };
    const onBuffered = () => {
      setBuffered(offsetRanges(audio.buffered, offset));
      if (Number.isFinite(audio.duration)) setMediaDuration(offset + audio.duration);
    };
    const onLoadedMetadata = () => {
      // The plan says where the stream is anchored and where its clock starts.
      const start = timeline.player_start_seconds;
      if (start > 0) audio.currentTime = start;
      onBuffered();
      if (wantPlayingRef.current) {
        audio.play().catch((err: unknown) => {
          console.warn("music autoplay blocked", err);
          reportSession(true);
        });
      }
    };
    const onPlay = () => {
      setPlaying(true);
      reportSession(false);
    };
    const onPause = () => {
      setPlaying(false);
      // A pause that is neither the track ending nor the player changing
      // tracks is the listener's, wherever it came from (a media key, say).
      if (audio.ended || sessionRef.current !== session) return;
      setWant(false);
      reportSession(true);
    };
    const onSeeked = () => {
      setPosition(position());
      reportSession(audio.paused);
    };
    const onEnded = () => {
      if (!trackAfterFinishRef.current) {
        // The queue is over: end the session now instead of holding its slot
        // until the paused-session reaper runs. Play starts the track again.
        reportSession(true);
        idleRef.current = true;
        setPlaying(false);
        sessionRef.current = null;
        setSession(null);
        stopSession(session.sessionId);
        return;
      }
      // The stop that follows records the play from the last reported
      // position, so report the end: a short track's last interval report can
      // fall before the point the server counts as played.
      reportSession(false);
      callbacksRef.current.onFinished();
    };
    const onError = () => {
      const err = audio.error;
      console.error("music audio error", {
        code: err?.code,
        message: err?.message,
        networkState: audio.networkState,
        readyState: audio.readyState,
      });
      void recoverFromPlanFailure({
        classification: "decoder_error",
        message: err?.message || "The browser rejected the audio stream.",
      });
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("progress", onBuffered);
    audio.addEventListener("durationchange", onBuffered);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("progress", onBuffered);
      audio.removeEventListener("durationchange", onBuffered);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [
    audioRef,
    recoverFromPlanFailure,
    reportSession,
    session,
    setPosition,
    setWant,
    startSession,
    stopSession,
  ]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => reportSession(false), REPORT_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [playing, reportSession]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [audioRef, muted, volume]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio && !audio.paused) audio.pause();
      // A removed element's media events never reach the document.
      if (audio) mediaElementReleased(audio);
    };
  }, [audioRef]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      const current = sessionRef.current;
      const limit = durationRef.current > 0 ? Math.max(0, durationRef.current - 1) : Infinity;
      const target = Math.min(safeNumber(seconds), limit);
      setPosition(target);
      if (audio && current?.plan.timeline.can_seek_anywhere) {
        audio.currentTime = Math.max(0, target - current.plan.timeline.timeline_offset_seconds);
        return;
      }
      // A converted stream is anchored where it started, and a stopped track
      // has no stream: start the track again at the target.
      if (idleRef.current) setWant(true);
      restoredRef.current = null;
      startPositionRef.current = target;
      setSeekRestart((count) => count + 1);
    },
    [audioRef, setPosition, setWant],
  );

  const play = useCallback((): Promise<void> => {
    setWant(true);
    if (idleRef.current) {
      restoredRef.current = null;
      callbacksRef.current.onRestart();
      return Promise.resolve();
    }
    const audio = audioRef.current;
    // Still loading: the track plays once its stream is in.
    if (!audio || !sessionRef.current) return Promise.resolve();
    return audio.play();
  }, [audioRef, setWant]);

  const pause = useCallback(() => {
    setWant(false);
    audioRef.current?.pause();
  }, [audioRef, setWant]);

  const playSafely = useCallback(() => {
    play().catch((err: unknown) => console.error("music play failed", err));
  }, [play]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const sounding = Boolean(audio && sessionRef.current && !audio.paused);
    const aboutToSound = !sessionRef.current && !idleRef.current && wantPlayingRef.current;
    if (sounding || aboutToSound) pause();
    else playSafely();
  }, [audioRef, pause, playSafely]);

  const skip = useCallback((delta: number) => seekTo(currentTimeRef.current + delta), [seekTo]);

  const next = useCallback(() => {
    setWant(true);
    callbacksRef.current.onNext();
  }, [setWant]);

  const previous = useCallback(() => {
    if (currentTimeRef.current > RESTART_THRESHOLD_SECONDS && !idleRef.current) {
      seekTo(0);
      return;
    }
    setWant(true);
    callbacksRef.current.onPrevious();
  }, [seekTo, setWant]);

  const setVolume = useCallback(
    (nextVolume: number) => {
      const clamped = Math.min(1, Math.max(0, Number.isFinite(nextVolume) ? nextVolume : 1));
      setVolumeState(clamped);
      persistVolume(clamped, muted);
    },
    [muted],
  );

  const setMuted = useCallback(
    (nextMuted: boolean) => {
      setMutedState(nextMuted);
      persistVolume(volume, nextMuted);
    },
    [volume],
  );

  const requestStop = useCallback(() => callbacksRef.current.onStopRequested(), []);
  useMusicRemoteCommands(session?.sessionId ?? null, {
    audioRef,
    play,
    pause,
    seekTo,
    setVolume,
    setMuted,
    onStopRequested: requestStop,
  });

  return {
    streamUrl: session?.streamUrl ?? "",
    loading,
    // A track that is loading to play counts as playing, so the transport
    // does not flick to Play between tracks.
    playing: playing || (loading && wantsPlaying),
    currentTime,
    duration,
    buffered,
    volume,
    muted,
    togglePlay,
    play: playSafely,
    pause,
    seekTo,
    skip,
    next,
    previous,
    setVolume,
    setMuted,
  };
}
