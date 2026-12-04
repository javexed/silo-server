import { Cast, Check, MonitorSpeaker, Smartphone } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { discoverMusicScreens, useMusicScreens } from "@/lib/music/remote";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";

/**
 * Where the music plays: here, or on one of the profile's screens (a
 * television showing Silo Music's television page). Shown once a screen is
 * there to choose. Choosing one hands over what plays here and makes this
 * page its remote.
 */
export default function MusicScreenPicker({
  variant,
  className,
}: {
  /** `row` for the sidebar, with its label; `icon` for a header. */
  variant: "row" | "icon";
  className?: string;
}) {
  const t = useT();
  const screens = useMusicScreens();
  const music = useMusicPlaybackController();
  const target = music?.remoteScreen ?? null;
  if (!music || screens.length === 0) return null;

  const label = target
    ? t("web.music.remote.playingOn", { name: target.name })
    : t("web.music.remote.choose");
  const option = "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-start text-sm";
  return (
    <Popover onOpenChange={(open) => open && discoverMusicScreens()}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={variant === "icon" ? label : undefined}
          title={variant === "icon" ? label : undefined}
          className={cn(
            variant === "row"
              ? "hover:bg-sidebar-accent flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-start text-sm font-semibold"
              : "flex size-11 items-center justify-center rounded-full",
            target ? "text-primary" : "text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          <Cast aria-hidden="true" className={variant === "row" ? "size-4.5 shrink-0" : "size-5"} />
          {variant === "row" && (
            <span dir="auto" className="truncate">
              {label}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <p className="text-muted-foreground px-3 pt-1 pb-2 text-xs font-semibold">
          {t("web.music.remote.heading")}
        </p>
        <ul className="grid list-none gap-0.5">
          <li>
            <button
              type="button"
              aria-pressed={target === null}
              onClick={() => music.playOnScreen(null)}
              className={cn(option, "hover:bg-muted/60", target === null && "font-semibold")}
            >
              <Smartphone aria-hidden="true" className="size-4.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t("web.music.remote.thisDevice")}</span>
              {target === null && <Check aria-hidden="true" className="text-primary size-4" />}
            </button>
          </li>
          {screens.map((screen) => {
            const chosen = target?.id === screen.id;
            return (
              <li key={screen.id}>
                <button
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => music.playOnScreen(screen.id)}
                  className={cn(option, "hover:bg-muted/60", chosen && "font-semibold")}
                >
                  <MonitorSpeaker aria-hidden="true" className="size-4.5 shrink-0" />
                  <span className="grid min-w-0 flex-1">
                    <span dir="auto" className="truncate">
                      {screen.name}
                    </span>
                    {!screen.ready && (
                      <span className="text-muted-foreground text-xs">
                        {t("web.music.remote.notReady")}
                      </span>
                    )}
                  </span>
                  {chosen && <Check aria-hidden="true" className="text-primary size-4" />}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
