import MusicTrackList from "@/components/music/MusicTrackList";
import { useT } from "@/i18n";
import type { MusicTrack } from "@/lib/music/tracks";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";

/**
 * The tracks a music search matched. A row plays its track alone: the search
 * asked for that song, and its album is one step away in the row's menu.
 */
export default function MusicTrackSearchResults({ tracks }: { tracks: readonly MusicTrack[] }) {
  const t = useT();
  const music = useMusicPlaybackController();
  const title = t("web.music.search.tracks");
  const loaded = music?.currentTrack?.contentId;
  return (
    <section aria-labelledby="search-music-tracks" className="space-y-3">
      <h2 id="search-music-tracks" className="text-lg font-semibold">
        {title}
      </h2>
      <MusicTrackList
        tracks={tracks}
        label={title}
        currentTrackId={loaded}
        playing={Boolean(music?.playing)}
        onPlay={(track) => music?.playTracks([track], 0)}
      />
    </section>
  );
}
