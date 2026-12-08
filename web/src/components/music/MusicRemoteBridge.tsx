import { useEffect, useMemo } from "react";

import type { EventsEventMessage } from "@/api/types";
import { useEventChannel } from "@/components/realtimeEventsContext";
import { useMusicRemoteAvailable } from "@/hooks/queries/personSearch";
import { receiveMusicRemoteMessage, setMusicRemoteListening } from "@/lib/music/remote";

/**
 * Connects this page to the music remote while it is mounted: the messages
 * the profile's music clients send each other arrive on the music_remote
 * events channel and are handed to lib/music/remote. Silo Music's frames
 * mount it; the rest of the site neither offers screens nor is one. A
 * server that does not relay for this profile (a demo) gets no connection,
 * so no screen is heard and "Play on a screen" never shows.
 */
export default function MusicRemoteBridge() {
  return useMusicRemoteAvailable() ? <RemoteBridge /> : null;
}

function RemoteBridge() {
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
