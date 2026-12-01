import { useCallback, type RefObject } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import { usePlaybackRealtime } from "@/player/hooks/usePlaybackRealtime";
import type { PlaybackRealtimeCommandEnvelope } from "@/player/realtime-protocol";

interface MusicRemoteControls {
  audioRef: RefObject<HTMLAudioElement | null>;
  /** Rejects when the browser refuses to play, so the command reports it. */
  play: () => Promise<void>;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  /** The server stopped the session. */
  onStopRequested: () => void;
}

function readNumber(payload: Record<string, unknown> | undefined, ...keys: string[]) {
  for (const key of keys) {
    const value = payload?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function readString(payload: Record<string, unknown> | undefined, key: string) {
  const value = payload?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Carries out the commands the server sends a playback session over its
 * control socket: an administrator pausing, stopping or messaging the session,
 * and the server announcing a restart.
 */
export function useMusicRemoteCommands(
  sessionId: string | null,
  { audioRef, play, pause, seekTo, setVolume, setMuted, onStopRequested }: MusicRemoteControls,
) {
  const onCommand = useCallback(
    async (command: PlaybackRealtimeCommandEnvelope) => {
      const audio = audioRef.current;
      switch (command.name) {
        case "pause":
          pause();
          return;
        case "unpause":
          await play();
          return;
        case "play_pause":
          if (!audio || audio.paused) await play();
          else pause();
          return;
        case "seek": {
          const position = readNumber(command.payload, "position", "position_seconds", "seconds");
          if (position === null) throw new Error("missing_seek_position");
          seekTo(position);
          return;
        }
        case "set_volume": {
          const nextVolume = readNumber(command.payload, "volume", "level");
          if (nextVolume === null) throw new Error("missing_volume");
          setVolume(nextVolume);
          if (nextVolume > 0) setMuted(false);
          return;
        }
        case "display_message":
          toast.info(readString(command.payload, "message") ?? t("web.music.player.serverMessage"));
          return;
        case "server_restarting":
        case "server_shutting_down":
          toast.warning(
            readString(command.payload, "message") ??
              (command.name === "server_restarting"
                ? t("web.music.player.serverRestarting")
                : t("web.music.player.serverShuttingDown")),
          );
          return;
        case "stop":
        case "terminate":
          audio?.pause();
          window.setTimeout(onStopRequested, 0);
          return;
        default:
          throw new Error("unsupported");
      }
    },
    [audioRef, onStopRequested, pause, play, seekTo, setMuted, setVolume],
  );

  usePlaybackRealtime({ sessionId, onCommand });
}
