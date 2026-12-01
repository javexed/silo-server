import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { CircleButton } from "@/player/components/CircleButton";
import type { MusicQueueControls } from "./musicQueue";
import type { MusicPlayback } from "./useMusicPlayback";

interface MusicTransportProps {
  playback: MusicPlayback;
  queue: MusicQueueControls;
  /** `bar` for the mini bar; `full` for the now-playing view's larger play disc. */
  size: "bar" | "full";
  /** Hide shuffle and repeat below `sm`, where the bar has no room for them. */
  compactOnPhone?: boolean;
}

function ToggleButton({
  pressed,
  label,
  onClick,
  className,
  children,
}: {
  pressed: boolean;
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "relative flex h-10 w-10 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-white/75 focus-visible:outline-none",
        pressed ? "text-primary" : "text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      {children}
      {pressed && (
        <span aria-hidden="true" className="bg-primary absolute bottom-1 h-1 w-1 rounded-full" />
      )}
    </button>
  );
}

/** Shuffle, previous, play or pause, next, repeat. Reads left to right in every language. */
export function MusicTransport({ playback, queue, size, compactOnPhone }: MusicTransportProps) {
  const t = useT();
  const { repeat, shuffle } = queue.state;
  const edge = compactOnPhone ? "max-sm:hidden" : undefined;
  const playIcon = size === "full" ? "h-8 w-8" : "h-5 w-5";
  const repeatLabel =
    repeat === "one"
      ? t("web.music.player.repeatOne")
      : repeat === "all"
        ? t("web.music.player.repeatAll")
        : t("web.music.player.repeatOff");

  return (
    <div dir="ltr" className="flex flex-none items-center justify-center gap-2 sm:gap-3">
      <ToggleButton
        pressed={shuffle}
        label={t("web.music.player.shuffle")}
        onClick={queue.toggleShuffle}
        className={edge}
      >
        <Shuffle className="h-4 w-4" />
      </ToggleButton>
      <CircleButton
        size="sm"
        variant="secondary"
        ariaLabel={t("web.music.player.previous")}
        title={t("web.music.player.previousTitle")}
        onClick={playback.previous}
      >
        <SkipBack className="h-4 w-4" fill="currentColor" />
      </CircleButton>
      <CircleButton
        size={size === "full" ? "lg" : "md"}
        variant="primary"
        ariaLabel={playback.playing ? t("web.music.player.pause") : t("web.music.player.play")}
        title={
          playback.playing ? t("web.music.player.pauseTitle") : t("web.music.player.playTitle")
        }
        onClick={playback.togglePlay}
        data-paused={!playback.playing}
      >
        {playback.playing ? (
          <Pause className={playIcon} strokeWidth={0} fill="currentColor" />
        ) : (
          // eslint-disable-next-line silo/no-physical-direction -- centres the play triangle, which doesn't mirror
          <Play className={cn("ml-[2px]", playIcon)} strokeWidth={0} fill="currentColor" />
        )}
      </CircleButton>
      <CircleButton
        size="sm"
        variant="secondary"
        ariaLabel={t("web.music.player.next")}
        title={t("web.music.player.nextTitle")}
        onClick={playback.next}
        disabled={!queue.hasNext}
      >
        <SkipForward className="h-4 w-4" fill="currentColor" />
      </CircleButton>
      <ToggleButton
        pressed={repeat !== "off"}
        label={repeatLabel}
        onClick={queue.cycleRepeat}
        className={edge}
      >
        {repeat === "one" ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
      </ToggleButton>
    </div>
  );
}
