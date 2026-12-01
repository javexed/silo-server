import { useCallback } from "react";

import { useUserLibraries } from "@/hooks/queries/libraries";
import { useSettingValue, useSetSettingValue } from "@/hooks/queries/settingValues";
import type { SettingIdentity } from "@/hooks/queries/settingValues";
import { reportOfflineSettingFailure } from "@/hooks/queries/settingWriteOffline";
import { SETTING_KEYS } from "@/lib/settingsContract";
import { CATALOG_REQUEST_PAGE_PARAM } from "@/pages/catalogSearchParams";

/** A search scope the `search.media_scope` setting can store: "video" = movies & series, "audiobook" = books. */
export type StoredSearchMediaScope = "all" | "video" | "audiobook";

/**
 * Coarse search scope. "music" (the albums and artists of music libraries)
 * applies to the search it is picked on; the setting has no value for it.
 */
export type SearchMediaScope = StoredSearchMediaScope | "music";

export const DEFAULT_SEARCH_MEDIA_SCOPE: StoredSearchMediaScope = "video";

/** `search.media_scope` is profile-wide in the contract (no device scope). */
const PROFILE_SCOPE: SettingIdentity = { scope: "profile" };

export function parseSearchMediaScope(
  value: string | null | undefined,
): StoredSearchMediaScope | null {
  return value === "all" || value === "video" || value === "audiobook" ? value : null;
}

/**
 * Server-persisted preference for the default search scope. Search entry
 * points (global search, the catalog search page) apply this scope when the
 * URL doesn't carry an explicit `type` param, and the scope chips write back
 * to it so the choice sticks across sessions and devices.
 */
export function useSearchMediaScope() {
  const { value } = useSettingValue<string>(SETTING_KEYS.SEARCH_MEDIA_SCOPE);
  const setSetting = useSetSettingValue();

  const scope = parseSearchMediaScope(value) ?? DEFAULT_SEARCH_MEDIA_SCOPE;

  const setScope = useCallback(
    (next: StoredSearchMediaScope) => {
      // Attached to the request, so the failure is still reported if the page
      // unmounts first; a per-call mutate callback would not run then.
      setSetting
        .mutateAsync({ key: SETTING_KEYS.SEARCH_MEDIA_SCOPE, value: next, identity: PROFILE_SCOPE })
        .catch(reportOfflineSettingFailure);
    },
    [setSetting],
  );

  // While the setting loads, scope falls back to the contract default
  // ("video") so consumers can fetch immediately; a differing stored
  // preference simply refetches once it arrives.
  return { scope, setScope };
}

/**
 * The search page's scope chips: the chip a query's media scope shows, and a
 * pick that saves the preference and puts the scope in the URL. A new scope
 * searches other TMDB types, so the request pager starts over. The Music chip
 * is offered when the profile has a music library, and is not saved.
 */
export function useSearchScopeChips(
  mediaScope: string | undefined,
  searchParams: URLSearchParams,
  setSearchParams: (next: URLSearchParams) => void,
) {
  const { setScope } = useSearchMediaScope();
  const { data: libraries } = useUserLibraries();
  const musicAvailable = libraries?.some((library) => library.type === "music") ?? false;
  const activeScope: SearchMediaScope =
    mediaScope === "audiobook"
      ? "audiobook"
      : mediaScope === "music"
        ? "music"
        : mediaScope
          ? "video"
          : "all";
  const onScopeChange = useCallback(
    (scope: SearchMediaScope) => {
      if (scope !== "music") setScope(scope);
      const next = new URLSearchParams(searchParams);
      next.delete(CATALOG_REQUEST_PAGE_PARAM);
      next.set("type", scope);
      setSearchParams(next);
    },
    [searchParams, setScope, setSearchParams],
  );
  return { activeScope, onScopeChange, musicAvailable: musicAvailable || activeScope === "music" };
}
