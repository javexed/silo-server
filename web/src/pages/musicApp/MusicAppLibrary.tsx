import { useCallback, useState, useSyncExternalStore } from "react";
import { LayoutGrid, List, Search } from "lucide-react";
import { Direction } from "radix-ui";
import { useSearchParams } from "react-router";

import { useRefreshMusicPlays } from "@/hooks/queries/musicAlbums";
import { useLikedTracks, useOwnPlaylists } from "@/hooks/queries/musicTracks";
import { useDebounce } from "@/hooks/useDebounce";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { numberText, useT, type MessageKey } from "@/i18n";
import { MUSIC_LIBRARY_TABS, type MusicLibraryTab } from "@/lib/music/app";
import { cn } from "@/lib/utils";
import { storage } from "@/utils/storage";
import { TAB_LABELS, type AlbumType, type LibrarySort, type LibraryView } from "./libraryModel";
import { AlbumsTab, ArtistsTab, LikedTab, PlaylistsTab, SongsTab } from "./LibraryTabs";
import { useMusicAppLibraryId } from "./musicLibraryChoice";

const SORT_LABELS: Record<LibrarySort, MessageKey> = {
  played: "web.music.home.recentlyPlayed",
  added: "web.music.home.recentlyAdded",
  title: "web.music.app.library.sortTitle",
  year: "web.music.app.library.sortYear",
};

/** The orders each tab can be put in; a tab with one has no choice to offer. */
const TAB_SORTS: Record<MusicLibraryTab, readonly LibrarySort[]> = {
  playlists: ["added", "title"],
  albums: ["played", "added", "title", "year"],
  artists: ["title", "played"],
  songs: ["title"],
  liked: ["added", "title"],
  singles: ["title"],
};

const ALBUM_TYPES: readonly { type: AlbumType; label: MessageKey }[] = [
  { type: "album", label: "web.music.browse.albumsTab" },
  { type: "compilation", label: "web.music.artist.groupCompilations" },
  { type: "live", label: "web.music.artist.groupLive" },
];

function isTab(value: string | null): value is MusicLibraryTab {
  return MUSIC_LIBRARY_TABS.includes(value as MusicLibraryTab);
}

// Grid or list is how this browser shows the library, whatever the tab.
const viewListeners = new Set<() => void>();
function useLibraryView(): [LibraryView, (view: LibraryView) => void] {
  const stored = useSyncExternalStore(
    (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    () => storage.get(storage.KEYS.MUSIC_APP_LIBRARY_VIEW),
  );
  const setView = useCallback((view: LibraryView) => {
    storage.set(storage.KEYS.MUSIC_APP_LIBRARY_VIEW, view);
    for (const listener of viewListeners) listener();
  }, []);
  return [stored === "list" ? "list" : "grid", setView];
}

/**
 * The app's library: the profile's playlists and liked songs, and the music
 * library's albums, artists, songs and singles, each a tab with what it can
 * be sorted and narrowed by.
 */
export default function MusicAppLibrary() {
  const t = useT();
  const title = t("web.music.app.nav.library");
  useDocumentTitle(title);
  useRefreshMusicPlays();
  const libraryId = useMusicAppLibraryId();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: MusicLibraryTab = isTab(tabParam) ? tabParam : "albums";
  const sorts = TAB_SORTS[tab];
  const sortParam = searchParams.get("sort") as LibrarySort | null;
  const sort = sortParam && sorts.includes(sortParam) ? sortParam : sorts[0]!;
  const typeParam = searchParams.get("type");
  const type =
    tab === "albums" ? ALBUM_TYPES.find((entry) => entry.type === typeParam)?.type : undefined;
  const [filter, setFilter] = useState("");
  const debouncedFilter = useDebounce(filter.trim(), 250);
  const [view, setView] = useLibraryView();
  const [artistTotal, setArtistTotal] = useState<number | null>(null);
  const rtl = Direction.useDirection() === "rtl";

  const playlistCount = useOwnPlaylists().data?.length;
  const likedCount = useLikedTracks().data?.length;
  const counts: Partial<Record<MusicLibraryTab, number | null | undefined>> = {
    playlists: playlistCount,
    artists: artistTotal,
    liked: likedCount,
  };

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };
  const pickTab = (next: MusicLibraryTab) => {
    setFilter("");
    update({ tab: next, sort: null, type: null });
  };
  // Songs come as rows; a grid of them would be a grid of their albums.
  const hasViews = tab === "playlists" || tab === "albums" || tab === "artists";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
        <label className="bg-surface border-border focus-within:border-foreground/40 flex min-h-11 w-full max-w-xs items-center gap-2 rounded-full border px-4">
          <Search aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
          <span className="sr-only">{t("web.music.app.library.filter")}</span>
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("web.music.app.library.filter")}
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
      </div>

      <div
        role="tablist"
        aria-label={t("web.music.app.library.sections")}
        className="flex flex-wrap gap-2"
        onKeyDown={(event) => {
          // The arrow keys move along the tabs, as in any tab list; the row
          // follows the reading direction.
          const forward = rtl ? "ArrowLeft" : "ArrowRight";
          const back = rtl ? "ArrowRight" : "ArrowLeft";
          if (event.key !== forward && event.key !== back) return;
          event.preventDefault();
          const count = MUSIC_LIBRARY_TABS.length;
          const step = event.key === forward ? 1 : count - 1;
          const next = MUSIC_LIBRARY_TABS[(MUSIC_LIBRARY_TABS.indexOf(tab) + step) % count]!;
          pickTab(next);
          document.getElementById(`music-library-tab-${next}`)?.focus();
        }}
      >
        {MUSIC_LIBRARY_TABS.map((entry) => {
          const selected = entry === tab;
          const count = counts[entry];
          return (
            <button
              key={entry}
              type="button"
              role="tab"
              id={`music-library-tab-${entry}`}
              aria-selected={selected}
              aria-controls="music-library-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => pickTab(entry)}
              className={cn(
                "min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors",
                selected
                  ? "bg-foreground text-background border-foreground"
                  : "border-border text-foreground/80 hover:text-foreground hover:border-foreground/40",
              )}
            >
              {t(TAB_LABELS[entry])}
              {typeof count === "number" && (
                <span className="ms-1.5 font-medium opacity-75">{numberText(count)}</span>
              )}
            </button>
          );
        })}
      </div>

      {(sorts.length > 1 || tab === "albums" || hasViews) && (
        <div className="border-border flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b pb-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {sorts.length > 1 && (
              <div
                role="group"
                aria-label={t("web.music.app.library.sort")}
                className="flex flex-wrap items-center gap-1"
              >
                <span aria-hidden="true" className="text-muted-foreground me-1 text-sm">
                  {t("web.music.app.library.sort")}
                </span>
                {sorts.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={entry === sort}
                    onClick={() => update({ sort: entry === sorts[0] ? null : entry })}
                    className={cn(
                      "min-h-11 rounded-md px-3 text-sm transition-colors",
                      entry === sort
                        ? "bg-surface-raised text-foreground font-semibold"
                        : "text-foreground/80 hover:text-foreground font-medium",
                    )}
                  >
                    {t(
                      tab === "artists" && entry === "played"
                        ? "web.music.app.library.sortMostPlayed"
                        : SORT_LABELS[entry],
                    )}
                  </button>
                ))}
              </div>
            )}
            {tab === "albums" && (
              <div
                role="group"
                aria-label={t("web.music.app.library.type")}
                className="flex flex-wrap items-center gap-1.5"
              >
                <span aria-hidden="true" className="text-muted-foreground me-1 text-sm">
                  {t("web.music.app.library.type")}
                </span>
                {ALBUM_TYPES.map((entry) => (
                  <button
                    key={entry.type}
                    type="button"
                    aria-pressed={entry.type === type}
                    onClick={() => update({ type: entry.type === type ? null : entry.type })}
                    className={cn(
                      "min-h-11 rounded-full border px-3 text-sm transition-colors",
                      entry.type === type
                        ? "bg-foreground text-background border-foreground font-semibold"
                        : "border-border text-foreground/80 hover:text-foreground font-medium",
                    )}
                  >
                    {t(entry.label)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {hasViews && (
            <div role="group" aria-label={t("web.music.app.library.view")} className="flex gap-1">
              {(
                [
                  ["grid", LayoutGrid, "web.music.app.library.viewGrid"],
                  ["list", List, "web.music.app.library.viewList"],
                ] as const
              ).map(([entry, Icon, label]) => (
                <button
                  key={entry}
                  type="button"
                  aria-pressed={entry === view}
                  aria-label={t(label)}
                  title={t(label)}
                  onClick={() => setView(entry)}
                  className={cn(
                    "flex size-11 items-center justify-center rounded-md transition-colors",
                    entry === view
                      ? "bg-surface-raised text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4.5" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div id="music-library-panel" role="tabpanel" aria-labelledby={`music-library-tab-${tab}`}>
        {tab === "playlists" && <PlaylistsTab sort={sort} filter={debouncedFilter} view={view} />}
        {tab === "liked" && <LikedTab sort={sort} filter={debouncedFilter} />}
        {libraryId > 0 && tab === "albums" && (
          <AlbumsTab
            libraryId={libraryId}
            sort={sort}
            type={type}
            filter={debouncedFilter}
            view={view}
          />
        )}
        {libraryId > 0 && tab === "artists" && (
          <ArtistsTab
            libraryId={libraryId}
            sort={sort}
            filter={debouncedFilter}
            view={view}
            onTotal={setArtistTotal}
          />
        )}
        {libraryId > 0 && (tab === "songs" || tab === "singles") && (
          <SongsTab libraryId={libraryId} tab={tab} filter={debouncedFilter} />
        )}
      </div>
    </div>
  );
}
