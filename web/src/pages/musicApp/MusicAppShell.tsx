import { Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  ChevronLeft,
  Download,
  Home,
  LibraryBig,
  Music,
  Radio,
  Search,
  Tv,
  type LucideIcon,
} from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import MusicRemoteBridge from "@/components/music/MusicRemoteBridge";
import MusicScreenPicker from "@/components/music/MusicScreenPicker";
import { MusicSidebarRows } from "@/components/music/MusicSidebarLibrary";
import { RouteLoading } from "@/components/RouteLoading";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT, type MessageKey } from "@/i18n";
import {
  MUSIC_APP_MANIFEST,
  MUSIC_APP_PATH,
  MUSIC_TV_PATH,
  isMusicAppPath,
  musicAppHref,
  visibleMusicAppSearchBox,
} from "@/lib/music/app";
import { buildMusicHomeHref } from "@/lib/music/albums";
import { useInstallPrompt } from "@/lib/music/installPrompt";
import { getInitials } from "@/lib/text";
import { cn } from "@/lib/utils";
import { useMusicPlaybackController } from "@/pages/music/player/musicPlaybackContext";
import { storage } from "@/utils/storage";
import MusicAppSearchBox from "./MusicAppSearchBox";
import {
  chooseMusicAppLibrary,
  MusicAppLibraryContext,
  useMusicAppLibraries,
} from "./musicLibraryChoice";

import "./musicApp.css";

/** The search parameter the installed app starts with: it opens where it was left. */
export const MUSIC_APP_LAUNCH_PARAM = "launch";

const SECTIONS: readonly { path: string; label: MessageKey; icon: LucideIcon }[] = [
  { path: "", label: "web.music.app.nav.home", icon: Home },
  { path: "search", label: "web.music.app.nav.search", icon: Search },
  { path: "library", label: "web.music.app.nav.library", icon: LibraryBig },
  { path: "radio", label: "web.music.app.nav.radio", icon: Radio },
];

/** The section of the app a path is in: an album or an artist is part of the library. */
function sectionOf(pathname: string): string {
  const first = pathname.slice(MUSIC_APP_PATH.length).split("/").filter(Boolean)[0] ?? "";
  return first === "" || first === "search" || first === "radio" ? first : "library";
}

/**
 * Keeps the page the app is on in this browser, and takes the installed app,
 * which starts with the launch parameter, back to it.
 */
function useLastMusicAppRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const launching =
    location.pathname === MUSIC_APP_PATH && searchParams.has(MUSIC_APP_LAUNCH_PARAM);
  const here = `${location.pathname}${location.search}`;
  useEffect(() => {
    if (launching) {
      const last = storage.get(storage.KEYS.MUSIC_APP_ROUTE);
      const known = last && isMusicAppPath(last.split(/[?#]/)[0]!) ? last : MUSIC_APP_PATH;
      void navigate(known, { replace: true });
      return;
    }
    storage.set(storage.KEYS.MUSIC_APP_ROUTE, here);
  }, [here, launching, navigate]);
}

/** `/` goes to the search box from anywhere in the app that is not a text field. */
function useSearchShortcut() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      const input = visibleMusicAppSearchBox();
      if (input) input.focus();
      else void navigate(musicAppHref("search"));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
}

function SectionLink({
  section,
  active,
  layout,
}: {
  section: (typeof SECTIONS)[number];
  active: boolean;
  layout: "side" | "tab";
}) {
  const t = useT();
  const Icon = section.icon;
  return (
    <ViewTransitionLink
      to={musicAppHref(section.path)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "transition-colors",
        layout === "side"
          ? "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm"
          : "flex min-h-14 flex-col items-center justify-center gap-1 text-[0.6875rem]",
        active
          ? "text-foreground font-semibold"
          : "text-muted-foreground hover:text-foreground font-medium",
        layout === "side" && (active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent"),
      )}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {t(section.label)}
    </ViewTransitionLink>
  );
}

/**
 * Silo Music's own frame: a sidebar on a wide window, tabs under the page on a
 * phone, and nothing of the rest of Silo but the way back to it. The player's
 * bar sits beside the sidebar and above the tabs.
 */
export default function MusicAppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const { pathname } = useLocation();
  const { profile } = useCurrentProfile();
  const music = useMusicPlaybackController();
  const { libraries, library } = useMusicAppLibraries();
  const install = useInstallPrompt(MUSIC_APP_MANIFEST);
  const section = sectionOf(pathname);

  useLastMusicAppRoute();
  useSearchShortcut();

  // Marks the shell for app.css and musicApp.css: where the player's bar
  // starts and how far it stands off the bottom.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.musicShell = "true";
    return () => {
      delete root.dataset.musicShell;
    };
  }, []);

  // The queue left here last time comes back once, standing where it was.
  const restoreQueue = music?.restoreQueue;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !restoreQueue || !profile) return;
    restored.current = true;
    restoreQueue();
  }, [profile, restoreQueue]);

  const libraryId = library?.id ?? 0;
  return (
    <MusicAppLibraryContext.Provider value={libraryId}>
      <MusicRemoteBridge />
      <div className="music-app bg-background text-foreground min-h-dvh">
        <nav
          aria-label={t("web.music.app.name")}
          className="bg-sidebar border-sidebar-border fixed inset-y-0 start-0 z-30 hidden w-60 flex-col gap-5 overflow-y-auto border-e px-3 pt-5 pb-4 lg:flex"
        >
          <ViewTransitionLink
            to={MUSIC_APP_PATH}
            className="flex min-h-11 items-center gap-2.5 rounded-lg px-2"
          >
            <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg">
              <Music aria-hidden="true" className="size-4.5" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight">
              {t("web.music.app.name")}
            </span>
          </ViewTransitionLink>

          <ul className="grid list-none gap-0.5">
            {SECTIONS.map((entry) => (
              <li key={entry.path}>
                <SectionLink section={entry} active={entry.path === section} layout="side" />
              </li>
            ))}
          </ul>

          {libraries && libraries.length > 1 && library && (
            <label className="grid gap-1 px-3 text-xs">
              <span className="text-muted-foreground font-semibold">
                {t("web.music.app.library.choose")}
              </span>
              <select
                value={library.id}
                onChange={(event) => chooseMusicAppLibrary(Number(event.target.value))}
                className="bg-surface border-border min-h-11 rounded-lg border px-2 text-sm"
              >
                {libraries.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="min-h-0 flex-1">
            {libraryId > 0 && <MusicSidebarRows libraryId={libraryId} />}
          </div>

          <div className="border-sidebar-border grid gap-1 border-t pt-3">
            <MusicScreenPicker variant="row" />
            <ViewTransitionLink
              to={MUSIC_TV_PATH}
              className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium"
            >
              <Tv aria-hidden="true" className="size-4.5 shrink-0" />
              {t("web.music.tv.open")}
            </ViewTransitionLink>
            {install.available && (
              <button
                type="button"
                onClick={install.install}
                className="border-border hover:bg-sidebar-accent flex min-h-11 items-center gap-2.5 rounded-lg border px-3 text-start text-sm font-semibold"
              >
                <Download aria-hidden="true" className="size-4.5 shrink-0" />
                {t("web.music.app.install")}
              </button>
            )}
            <ViewTransitionLink
              to={library ? buildMusicHomeHref(library.id) : "/"}
              className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium"
            >
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
              {t("web.music.app.backToSilo")}
            </ViewTransitionLink>
          </div>
        </nav>

        <div className="music-app-page flex min-h-dvh flex-col lg:ms-60">
          <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-6 lg:hidden">
            <ViewTransitionLink
              to={library ? buildMusicHomeHref(library.id) : "/"}
              aria-label={t("web.music.app.backToSilo")}
              title={t("web.music.app.backToSilo")}
              className="text-muted-foreground hover:text-foreground -ms-2 flex size-11 items-center justify-center rounded-full"
            >
              <ChevronLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
            </ViewTransitionLink>
            <span className="font-display text-base font-bold tracking-tight">
              {t("web.music.app.name")}
            </span>
            <div className="flex items-center gap-1">
              <MusicScreenPicker variant="icon" />
              {install.available && (
                <button
                  type="button"
                  onClick={install.install}
                  aria-label={t("web.music.app.install")}
                  title={t("web.music.app.install")}
                  className="text-muted-foreground hover:text-foreground flex size-11 items-center justify-center rounded-full"
                >
                  <Download aria-hidden="true" className="size-5" />
                </button>
              )}
              <ProfileBadge />
            </div>
          </header>
          <header className="hidden items-center justify-between gap-4 px-10 pt-5 lg:flex">
            <MusicAppSearchBox className="w-full max-w-lg" showShortcut />
            <ProfileBadge />
          </header>
          <main id="main-content" className="min-w-0 flex-1">
            {/* A page's chunk loads inside the frame, which stays up. */}
            <Suspense fallback={<RouteLoading />}>{children}</Suspense>
          </main>
        </div>

        <nav
          aria-label={t("web.music.app.name")}
          className="music-app-tabs bg-background/95 border-border fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-md lg:hidden"
        >
          <ul className="grid list-none grid-cols-4">
            {SECTIONS.map((entry) => (
              <li key={entry.path}>
                <SectionLink section={entry} active={entry.path === section} layout="tab" />
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </MusicAppLibraryContext.Provider>
  );
}

/** Whose music this is: the profile's picture or initials, leading to the choice of profile. */
function ProfileBadge() {
  const t = useT();
  const { profile } = useCurrentProfile();
  if (!profile) return null;
  return (
    <ViewTransitionLink
      to="/profiles"
      aria-label={t("web.shell.sidebar.switchProfile")}
      title={profile.name}
      className="flex size-11 shrink-0 items-center justify-center rounded-full"
    >
      <Avatar className="size-9">
        {profile.avatar_url ? <AvatarImage src={profile.avatar_url} alt="" /> : null}
        <AvatarFallback className="bg-primary text-primary-foreground text-xs font-bold">
          {getInitials(profile.name)}
        </AvatarFallback>
      </Avatar>
    </ViewTransitionLink>
  );
}
