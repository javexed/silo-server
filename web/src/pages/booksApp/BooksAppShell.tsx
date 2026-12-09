import { Suspense, useEffect, type ReactNode } from "react";
import {
  BookOpen,
  ChevronLeft,
  Download,
  Home,
  LibraryBig,
  Search,
  type LucideIcon,
} from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import { RouteLoading } from "@/components/RouteLoading";
import ViewTransitionLink from "@/components/ViewTransitionLink";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT, type MessageKey } from "@/i18n";
import { BOOKS_APP_HOME, BOOKS_APP_MANIFEST, booksAppHref, isBooksAppPath } from "@/lib/books/app";
import { useInstallPrompt } from "@/lib/installPrompt";
import { getInitials } from "@/lib/text";
import { cn } from "@/lib/utils";
import { storage } from "@/utils/storage";
import BooksAppSearchBox from "./BooksAppSearchBox";
import {
  BooksAppLibraryContext,
  chooseBooksAppLibrary,
  useBooksAppLibraries,
} from "./booksLibraryChoice";

import "./booksApp.css";

/** The search parameter the installed app starts with: it opens where it was left. */
export const BOOKS_APP_LAUNCH_PARAM = "launch";

const SECTIONS: readonly { path: string; label: MessageKey; icon: LucideIcon }[] = [
  { path: "", label: "web.books.app.nav.home", icon: Home },
  { path: "search", label: "web.books.app.nav.search", icon: Search },
  { path: "library", label: "web.books.app.nav.library", icon: LibraryBig },
];

/** The section of the app a path is in: a book's page is part of the library. */
function sectionOf(pathname: string): string {
  const first = pathname.slice(BOOKS_APP_HOME.length).split("/").filter(Boolean)[0] ?? "";
  return first === "" || first === "search" ? first : "library";
}

/**
 * Keeps the page the app is on in this browser, and takes the installed app,
 * which starts with the launch parameter, back to it.
 */
function useLastBooksAppRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const launching =
    location.pathname === BOOKS_APP_HOME && searchParams.has(BOOKS_APP_LAUNCH_PARAM);
  const here = `${location.pathname}${location.search}`;
  useEffect(() => {
    if (launching) {
      const last = storage.get(storage.KEYS.BOOKS_APP_ROUTE);
      const known = last && isBooksAppPath(last.split(/[?#]/)[0]!) ? last : BOOKS_APP_HOME;
      void navigate(known, { replace: true });
      return;
    }
    storage.set(storage.KEYS.BOOKS_APP_ROUTE, here);
  }, [here, launching, navigate]);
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
      to={booksAppHref(section.path)}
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
 * Silo Books' own frame: a sidebar on a wide window, tabs under the page on a
 * phone, and nothing of the rest of Silo but the way back to it.
 */
export default function BooksAppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const { pathname } = useLocation();
  const { libraries, library } = useBooksAppLibraries();
  const install = useInstallPrompt(BOOKS_APP_MANIFEST);
  const section = sectionOf(pathname);
  const backToSilo = library ? `/library/${library.id}` : "/";

  useLastBooksAppRoute();

  return (
    <BooksAppLibraryContext.Provider value={library?.id ?? 0}>
      <div className="books-app bg-background text-foreground min-h-dvh">
        <nav
          aria-label={t("web.books.app.name")}
          className="bg-sidebar border-sidebar-border fixed inset-y-0 start-0 z-30 hidden w-60 flex-col gap-5 overflow-y-auto border-e px-3 pt-5 pb-4 lg:flex"
        >
          <ViewTransitionLink
            to={BOOKS_APP_HOME}
            className="flex min-h-11 items-center gap-2.5 rounded-lg px-2"
          >
            <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg">
              <BookOpen aria-hidden="true" className="size-4.5" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight">
              {t("web.books.app.name")}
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
                {t("web.books.app.library.choose")}
              </span>
              <select
                value={library.id}
                onChange={(event) => chooseBooksAppLibrary(Number(event.target.value))}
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

          <div className="min-h-0 flex-1" />

          <div className="border-sidebar-border grid gap-1 border-t pt-3">
            {install.available && (
              <button
                type="button"
                onClick={install.install}
                className="border-border hover:bg-sidebar-accent flex min-h-11 items-center gap-2.5 rounded-lg border px-3 text-start text-sm font-semibold"
              >
                <Download aria-hidden="true" className="size-4.5 shrink-0" />
                {t("web.books.app.install")}
              </button>
            )}
            <ViewTransitionLink
              to={backToSilo}
              className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium"
            >
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
              {t("web.books.app.backToSilo")}
            </ViewTransitionLink>
          </div>
        </nav>

        <div className="books-app-page flex min-h-dvh flex-col lg:ms-60">
          <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-6 lg:hidden">
            <ViewTransitionLink
              to={backToSilo}
              aria-label={t("web.books.app.backToSilo")}
              title={t("web.books.app.backToSilo")}
              className="text-muted-foreground hover:text-foreground -ms-2 flex size-11 items-center justify-center rounded-full"
            >
              <ChevronLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
            </ViewTransitionLink>
            <span className="font-display text-base font-bold tracking-tight">
              {t("web.books.app.name")}
            </span>
            <div className="flex items-center gap-1">
              {install.available && (
                <button
                  type="button"
                  onClick={install.install}
                  aria-label={t("web.books.app.install")}
                  title={t("web.books.app.install")}
                  className="text-muted-foreground hover:text-foreground flex size-11 items-center justify-center rounded-full"
                >
                  <Download aria-hidden="true" className="size-5" />
                </button>
              )}
              <ProfileBadge />
            </div>
          </header>
          <header className="hidden items-center justify-between gap-4 px-10 pt-5 lg:flex">
            <BooksAppSearchBox className="w-full max-w-lg" />
            <ProfileBadge />
          </header>
          <main id="main-content" className="min-w-0 flex-1">
            {/* A page's chunk loads inside the frame, which stays up. */}
            <Suspense fallback={<RouteLoading />}>{children}</Suspense>
          </main>
        </div>

        <nav
          aria-label={t("web.books.app.name")}
          className="books-app-tabs bg-background/95 border-border fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-md lg:hidden"
        >
          <ul className="grid list-none grid-cols-3">
            {SECTIONS.map((entry) => (
              <li key={entry.path}>
                <SectionLink section={entry} active={entry.path === section} layout="tab" />
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </BooksAppLibraryContext.Provider>
  );
}

/** Whose books these are: the profile's picture or initials, leading to the choice of profile. */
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
