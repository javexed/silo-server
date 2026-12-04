import { useEffect, useRef } from "react";

import { currentLyricLine, type MusicLyrics as Lyrics } from "@/hooks/queries/musicLyrics";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/** After the listener scrolls the lyrics, they are left alone this long. */
const HANDS_OFF_MS = 6000;

/**
 * A track's lyrics. Synced lyrics follow the music: the line being sung is
 * set off and kept in the middle of the box, and a line takes the player to
 * its time when `onSeek` is given. Lyrics without times are the text, to
 * scroll by hand.
 */
export default function MusicLyrics({
  lyrics,
  currentTime,
  onSeek,
  className,
  lineClassName,
}: {
  lyrics: Lyrics;
  /** Where the player is in the track, in seconds. */
  currentTime: number;
  /** Go to a line's time; without it the lines are not controls. */
  onSeek?: (seconds: number) => void;
  /** Sizes the scrolling box. */
  className?: string;
  lineClassName?: string;
}) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLLIElement>(null);
  const handsOffUntil = useRef(0);
  const current = currentLyricLine(lyrics, currentTime);

  // Keep the line being sung in the middle of the box, by scrolling the box
  // alone: scrollIntoView would move the page under it too.
  useEffect(() => {
    const box = boxRef.current;
    const line = currentRef.current;
    if (!box || !line || Date.now() < handsOffUntil.current) return;
    const top = line.offsetTop - (box.clientHeight - line.offsetHeight) / 2;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: Math.max(0, top), behavior: calm ? "auto" : "smooth" });
  }, [current]);

  const handsOff = () => {
    handsOffUntil.current = Date.now() + HANDS_OFF_MS;
  };

  return (
    <div
      ref={boxRef}
      onWheel={handsOff}
      onTouchMove={handsOff}
      className={cn("relative overflow-y-auto [scrollbar-width:thin]", className)}
    >
      <ol
        aria-label={t("web.music.player.lyrics")}
        data-synced={lyrics.synced || undefined}
        className="grid gap-1 py-2"
      >
        {lyrics.lines.map((line, index) => {
          const isCurrent = index === current;
          const style = cn(
            "block w-full rounded-lg px-2 py-1.5 text-start leading-snug transition-colors",
            lyrics.synced
              ? isCurrent
                ? "text-foreground font-bold"
                : index < current
                  ? "text-foreground/45"
                  : "text-foreground/70"
              : "text-foreground/90",
            lineClassName,
          );
          return (
            <li
              key={index}
              ref={isCurrent ? currentRef : null}
              aria-current={isCurrent ? "true" : undefined}
              className={line.text === "" ? "h-4" : undefined}
            >
              {line.text === "" ? null : onSeek && line.startMs !== undefined ? (
                <button
                  type="button"
                  dir="auto"
                  onClick={() => onSeek(line.startMs! / 1000)}
                  className={cn(style, "min-h-11 hover:bg-white/[0.06]")}
                >
                  {line.text}
                </button>
              ) : (
                <span dir="auto" className={style}>
                  {line.text}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
