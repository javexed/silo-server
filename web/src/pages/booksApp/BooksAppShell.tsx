import { Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { BookOpen, ChevronLeft, Home, LibraryBig, Search, type LucideIcon } from "lucide-react";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router";

import { RouteLoading } from "@/components/RouteLoading";
import { useT, type MessageKey } from "@/i18n";
import { BOOKS_APP_HOME, booksAppHref, isBooksAppPath } from "@/lib/books/app";
import { cn } from "@/lib/utils";
import { storage } from "@/utils/storage";
import { BooksAccountButton } from "./BooksAccount";
import { bookSheetOver } from "./bookSheet";
import { takeSwipedBack, useEdgeSwipeBack } from "./edgeSwipe";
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

/** Navigation state a tab's link carries: switching tabs does not slide, as on iOS. */
const TAB_STATE = { booksTab: true } as const;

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

/**
 * How the page that just opened arrives, as on iOS: a page opened from
 * another slides in from the trailing edge ("push"), going back slides the
 * one behind in from the leading edge ("pop"), and a tab switch, a replace
 * or a page whose history is unknown just appears. Worked out from the
 * router's own history keys, so the browser's back works the same.
 */
function usePageMotion() {
  const page = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const type = useNavigationType();
  const stack = useRef<string[]>([]);
  const wasSheet = useRef(false);
  useLayoutEffect(() => {
    const keys = stack.current;
    let motion: "push" | "pop" | null = null;
    if (type === "PUSH") {
      keys.push(location.key);
      motion = "push";
    } else if (type === "REPLACE") {
      keys[Math.max(0, keys.length - 1)] = location.key;
    } else {
      const at = keys.indexOf(location.key);
      if (at >= 0 && at < keys.length - 1) {
        keys.length = at + 1;
        motion = "pop";
      } else if (at < 0) {
        keys.push(location.key);
      }
    }
    const tab = (location.state as { booksTab?: boolean } | null)?.booksTab === true;
    // A book's sheet rising or going leaves the page under it where it is.
    const sheet = bookSheetOver(location) !== null;
    const sheetBefore = wasSheet.current;
    wasSheet.current = sheet;
    const element = page.current;
    if (!element) return;
    const swiped = motion === "pop" && takeSwipedBack();
    if (motion && !tab && !sheet && !sheetBefore && !swiped) element.dataset.motion = motion;
    else delete element.dataset.motion;
  }, [location, type]);
  return page;
}

/**
 * Silo Books' own frame: on a phone, tabs along the bottom as an iOS app
 * has them, and each page with its own bar (BooksPage); on a wide window, a
 * sidebar. Nothing of the rest of Silo but the way back to it.
 */
export default function BooksAppShell({ children }: { children: ReactNode }) {
  const t = useT();
  // Under a book's sheet, the page it was opened from is the one on screen.
  const location = useLocation();
  const { pathname } = bookSheetOver(location) ?? location;
  const { libraries, library } = useBooksAppLibraries();
  const section = sectionOf(pathname);
  const backToSilo = library ? `/library/${library.id}` : "/";
  useLastBooksAppRoute();
  const pageRef = usePageMotion();
  useEdgeSwipeBack(pageRef);

  return (
    <BooksAppLibraryContext.Provider value={library?.id ?? 0}>
      <div className="books-app bg-background text-foreground min-h-dvh">
        <nav
          aria-label={t("web.books.app.name")}
          className="bg-sidebar border-sidebar-border fixed inset-y-0 start-0 z-30 hidden w-60 flex-col gap-5 overflow-y-auto border-e px-3 pt-5 pb-4 lg:flex"
        >
          <Link
            to={BOOKS_APP_HOME}
            state={TAB_STATE}
            className="flex min-h-11 items-center gap-2.5 rounded-lg px-2"
          >
            <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg">
              <BookOpen aria-hidden="true" className="size-4.5" />
            </span>
            <span className="text-lg font-bold tracking-tight">{t("web.books.app.name")}</span>
          </Link>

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
            <Link
              to={backToSilo}
              className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium"
            >
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
              {t("web.books.app.backToSilo")}
            </Link>
          </div>
        </nav>

        <div className="books-app-page flex min-h-dvh flex-col lg:ms-60">
          <header className="hidden items-center justify-between gap-4 px-10 pt-5 lg:flex">
            <BooksAppSearchBox className="w-full max-w-lg" />
            <BooksAccountButton />
          </header>
          <main id="main-content" className="min-w-0 flex-1">
            {/* A page's chunk loads inside the frame, which stays up. */}
            <div ref={pageRef} key={pathname} className="books-page-motion">
              <Suspense fallback={<RouteLoading />}>{children}</Suspense>
            </div>
          </main>
        </div>

        <nav aria-label={t("web.books.app.name")} className="books-app-tabs lg:hidden">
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
  const { pathname } = useLocation();
  const Icon = section.icon;
  const href = booksAppHref(section.path);
  return (
    <Link
      to={href}
      state={TAB_STATE}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        // On iOS a tap on the tab you are on goes back to its top.
        if (active && pathname === href) {
          event.preventDefault();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }}
      className={cn(
        layout === "tab"
          ? "books-tab"
          : "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium",
        layout === "side" &&
          (active
            ? "bg-sidebar-accent text-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/60"),
      )}
    >
      <Icon aria-hidden="true" className={layout === "tab" ? "size-6" : "size-4.5 shrink-0"} />
      <span>{t(section.label)}</span>
    </Link>
  );
}
