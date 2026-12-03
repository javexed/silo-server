import { useState } from "react";
import { Search } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import { useT } from "@/i18n";
import { MUSIC_APP_SEARCH_ATTRIBUTE, musicAppHref } from "@/lib/music/app";
import { cn } from "@/lib/utils";

/** The key that focuses the box; a key's name, not text, so not translated. */
const SEARCH_KEY = "/";

/**
 * The app's search box. What is typed is the Search page's `q`: typing
 * anywhere else goes there.
 */
export default function MusicAppSearchBox({
  className,
  showShortcut = false,
  autoFocus = false,
}: {
  className?: string;
  /** Shows the `/` that focuses the box. */
  showShortcut?: boolean;
  autoFocus?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const searchPath = musicAppHref("search");
  const onSearch = pathname === searchPath;
  const query = onSearch ? (searchParams.get("q") ?? "") : "";
  // What is typed shows at once; the address follows, a page load behind on
  // the way to the Search page. Once the box is left, it shows the address.
  const [typed, setTyped] = useState<string | null>(null);
  const label = t("web.music.app.search.label");
  return (
    <label
      className={cn(
        "bg-surface border-border focus-within:border-foreground/40 flex min-h-11 items-center gap-2.5 rounded-full border px-4",
        className,
      )}
    >
      <Search aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
      <span className="sr-only">{label}</span>
      <input
        type="search"
        value={typed ?? query}
        autoFocus={autoFocus}
        onBlur={() => setTyped(null)}
        onChange={(event) => {
          const q = event.target.value;
          setTyped(q);
          void navigate(q ? `${searchPath}?q=${encodeURIComponent(q)}` : searchPath, {
            replace: onSearch,
          });
        }}
        placeholder={t("web.music.app.search.placeholder")}
        className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none"
        {...{ [MUSIC_APP_SEARCH_ATTRIBUTE]: "" }}
      />
      {showShortcut && (
        <kbd
          aria-hidden="true"
          className="border-border text-muted-foreground rounded border px-1.5 text-xs font-semibold"
        >
          {SEARCH_KEY}
        </kbd>
      )}
    </label>
  );
}
