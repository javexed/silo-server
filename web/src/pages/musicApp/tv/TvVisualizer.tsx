import type { RefObject } from "react";

import type { MusicLyrics } from "@/hooks/queries/musicLyrics";
import type { MusicTvVisualizerStyle } from "@/lib/music/tvSettings";
import { packOfStyle } from "@/lib/music/visualizerPacks";
import { useCoverColors } from "./coverColors";
import TvPack from "./TvPack";

// The sound, drawn in the ambient view. Every style is a visualizer pack,
// drawn by its own document in a sandboxed frame and told of the music
// frame by frame (TvPack.tsx): Bars and the others the server ships, and the
// ones an administrator uploaded. The lyric video is the Aurora pack held
// back; the view sets the words over it.

/** What a style needs to know of the track that plays. */
export interface VisualizerCover {
  url?: string;
  title: string;
  thumbhash?: string | null;
  /** Changes with the track. */
  trackKey: string;
  /** What a visualizer pack is told of the track besides. */
  track?: { title: string; artist?: string; album?: string; duration: number };
}

/**
 * Draws the playing audio in the ambient view, in the style given. Under
 * reduced motion every style is Pulse and glow, gently: the still cover with
 * its glow. `wordsOver` says the sung line is set over the view's lower
 * middle, where a cover in the middle makes room for it.
 */
export default function TvVisualizer({
  audioRef,
  style,
  cover,
  lyrics,
  reducedMotion,
  wordsOver = false,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  style: MusicTvVisualizerStyle;
  cover: VisualizerCover;
  lyrics?: MusicLyrics | null;
  reducedMotion: boolean;
  wordsOver?: boolean;
}) {
  const colors = useCoverColors(cover.url, cover.thumbhash);
  const drawn = reducedMotion ? "pulse" : style;
  const pack = packOfStyle(drawn);
  // A pack that is not there: the view does not ask for it.
  if (!pack) return null;
  return (
    <TvPack
      // Another pack is another frame, with its own revision; so is the
      // pack told to spare motion, which it is told when it starts.
      key={reducedMotion ? `${pack.id}:still` : pack.id}
      audioRef={audioRef}
      pack={pack}
      styleName={drawn}
      colors={colors}
      track={{
        key: cover.trackKey,
        title: cover.track?.title ?? cover.title,
        artist: cover.track?.artist,
        album: cover.track?.album,
        duration: cover.track?.duration ?? 0,
        coverUrl: cover.url,
      }}
      lyrics={lyrics}
      reducedMotion={reducedMotion}
      wordsOver={wordsOver}
    />
  );
}
