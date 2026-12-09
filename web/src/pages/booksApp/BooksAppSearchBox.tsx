import { useState } from "react";
import { Search } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import { useT } from "@/i18n";
import { booksAppHref } from "@/lib/books/app";
import { cn } from "@/lib/utils";

/**
 * The app's search box. What is typed is the Search page's `q`: typing
 * anywhere else goes there.
 */
export default function BooksAppSearchBox({
  className,
  autoFocus = false,
}: {
  className?: string;
  autoFocus?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const searchPath = booksAppHref("search");
  const onSearch = pathname === searchPath;
  const query = onSearch ? (searchParams.get("q") ?? "") : "";
  // What is typed shows at once; the address follows. Once the box is left,
  // it shows the address.
  const [typed, setTyped] = useState<string | null>(null);
  const label = t("web.books.app.search.label");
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
        placeholder={t("web.books.app.search.placeholder")}
        className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none"
      />
    </label>
  );
}
