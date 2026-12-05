import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { MusicLyrics } from "@/hooks/queries/musicLyrics";
import { lyricLineWords, lyricMoment, sameLyricMoment, type LyricMoment } from "./lyricMoments";
import { runVisualizerFrames } from "./visualizerLoop";

/** The words are looked at this often; the screen changes only when one more is sung. */
const WORDS_FRAME_MS = 50;

/**
 * The moment of the lyrics the music is at (lyricMoments.ts). `currentTime`
 * is the player's own, which a browser moves on a few times a second: while
 * the music plays, the audio element is asked in between, so that a word
 * comes when it is sung. `host` is told the frames, as a visualizer's canvas.
 */
function useLyricMoment(
  audioRef: RefObject<HTMLAudioElement | null>,
  hostRef: RefObject<HTMLElement | null>,
  lyrics: MusicLyrics,
  currentTime: number,
): LyricMoment | null {
  const coarse = useMemo(() => lyricMoment(lyrics, currentTime), [currentTime, lyrics]);
  // What the element said since, and how far into the track it was then.
  const [fine, setFine] = useState<{ at: number; moment: LyricMoment | null } | null>(null);
  // The player counts from the track's start; a stream that starts later
  // than the track does makes the element's time differ from it by that.
  const clock = useRef({ lyrics, ahead: 0 });
  useEffect(() => {
    const audio = audioRef.current;
    clock.current = { lyrics, ahead: audio ? currentTime - audio.currentTime : 0 };
  }, [audioRef, currentTime, lyrics]);
  useEffect(() => {
    const audio = audioRef.current;
    const host = hostRef.current;
    if (!audio || !host) return;
    return runVisualizerFrames(
      audio,
      host,
      () => {
        const { lyrics: sung, ahead } = clock.current;
        const at = audio.currentTime + ahead;
        const moment = lyricMoment(sung, at);
        setFine((before) =>
          before && sameLyricMoment(before.moment, moment) ? before : { at, moment },
        );
      },
      { frameMs: WORDS_FRAME_MS, settleMs: 0 },
    );
  }, [audioRef, hostRef]);
  // The element's word counts while it is the newer one, and not after a
  // seek took the player elsewhere.
  return fine && fine.at >= currentTime && fine.at - currentTime < 1 ? fine.moment : coarse;
}

/**
 * The line being sung, large, and the next one faint under it: over the
 * ambient view's picture (`overlay`), or as the picture itself (`video`),
 * where the track's title stands until the first line and after the last.
 * A line's words light up as they are sung, and lines come and go with a
 * little movement; `still` leaves both out and changes the line at once.
 * Lyrics without times show nothing over a picture, and leave the video with
 * the title.
 */
export default function TvLyricLines({
  audioRef,
  lyrics,
  currentTime,
  variant,
  still,
  title,
  artist,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  lyrics: MusicLyrics | undefined;
  currentTime: number;
  variant: "overlay" | "video";
  still: boolean;
  title: string;
  artist?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const synced = lyrics?.synced ? lyrics : NO_LYRICS;
  const moment = useLyricMoment(audioRef, hostRef, synced, currentTime);
  const index = moment?.mode === "line" ? moment.index : -1;
  const words = useMemo(
    () => (index >= 0 ? lyricLineWords(synced, index).words : []),
    [index, synced],
  );
  // The line that was sung before this one, to see it off.
  const [lines, setLines] = useState({ now: index, gone: -1 });
  if (lines.now !== index) setLines({ now: index, gone: lines.now });

  // Until the first line and after the last, the video names the track.
  const named =
    variant === "video" && (!moment || moment.mode === "before" || moment.mode === "after");
  const waiting = moment?.mode === "gap" || (moment?.mode === "before" && !named);
  const next =
    moment && moment.mode !== "after" && moment.next >= 0 ? synced.lines[moment.next]!.text : "";
  return (
    <div
      ref={hostRef}
      className="tv-lyric-lines"
      data-variant={variant}
      data-mode={moment?.mode ?? "none"}
      data-line={index >= 0 ? index : undefined}
      data-still={still || undefined}
      aria-hidden="true"
    >
      <div className="tv-lyric-now">
        {!still && lines.gone >= 0 && lines.gone !== index && (
          <p key={`gone-${lines.gone}`} dir="auto" className="tv-lyric-line" data-gone="">
            {synced.lines[lines.gone]?.text}
          </p>
        )}
        {index >= 0 && (
          <p key={index} dir="auto" className="tv-lyric-line">
            {words.map((word, at) => (
              <span key={at}>
                <span className="tv-lyric-word" data-sung={still || at < moment!.sung || undefined}>
                  {word.text}
                </span>
                {SPACE}
              </span>
            ))}
          </p>
        )}
        {named && (
          <p key="title" dir="auto" className="tv-lyric-line tv-lyric-title">
            {title}
          </p>
        )}
        {waiting && (
          <p key="gap" className="tv-lyric-dots">
            <span />
            <span />
            <span />
          </p>
        )}
      </div>
      <p dir="auto" className="tv-lyric-next">
        {named ? artist : next}
      </p>
    </div>
  );
}

const NO_LYRICS: MusicLyrics = { synced: false, lines: [] };
/** Between the words of a line: they are boxes, which only a space lets wrap as words do. */
const SPACE = " ";
