import { useEffect, useMemo } from "react";

import type { EventsEventMessage } from "@/api/types";
import { useEventChannel } from "@/components/realtimeEventsContext";
import { receiveMusicRemoteMessage, setMusicRemoteListening } from "@/lib/music/remote";

/**
 * Connects this page to the music remote while it is mounted: the messages
 * the profile's music clients send each other arrive on the music_remote
 * events channel and are handed to lib/music/remote. Silo Music's frames
 * mount it; the rest of the site neither offers screens nor is one.
 */
export default function MusicRemoteBridge() {
  const handlers = useMemo(
    () => ({
      onEvent: (message: unknown) => {
        const event = message as EventsEventMessage;
        if (event.event === "music_remote.message") receiveMusicRemoteMessage(event.data);
      },
    }),
    [],
  );
  useEventChannel("music_remote", handlers);
  useEffect(() => {
    setMusicRemoteListening(true);
    return () => setMusicRemoteListening(false);
  }, []);
  return null;
}
