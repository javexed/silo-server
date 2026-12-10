import { useState } from "react";
import { Check, ChevronRight, LogOut, Users } from "lucide-react";
import { Link } from "react-router";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useT } from "@/i18n";
import { getInitials } from "@/lib/text";
import { cn } from "@/lib/utils";
import BooksSheet from "./BooksSheet";
import { chooseBooksAppLibrary, useBooksAppLibraries } from "./booksLibraryChoice";

/**
 * The profile's picture, as the corner of an iOS app's first page has it,
 * opening a sheet with the profile, the library the app shows, and the ways
 * to another profile and back to the full site.
 */
export function BooksAccountButton() {
  const t = useT();
  const { profile } = useCurrentProfile();
  const { libraries, library } = useBooksAppLibraries();
  const [open, setOpen] = useState(false);
  const backToSilo = library ? `/library/${library.id}` : "/";
  if (!profile) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("web.books.app.account.label")}
        aria-haspopup="dialog"
        className="flex size-11 shrink-0 items-center justify-center rounded-full"
      >
        <ProfileAvatar name={profile.name} src={profile.avatar_url} className="size-9" />
      </button>
      <BooksSheet
        open={open}
        onOpenChange={setOpen}
        title={t("web.books.app.account.label")}
        action={
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-primary min-h-11 px-1 text-sm font-semibold"
          >
            {t("web.books.app.reader.done")}
          </button>
        }
      >
        <div className="grid gap-5 pb-5">
          <div className="bg-muted flex items-center gap-3 rounded-xl p-3">
            <ProfileAvatar name={profile.name} src={profile.avatar_url} className="size-12" />
            <p dir="auto" className="min-w-0 truncate text-lg font-semibold">
              {profile.name}
            </p>
          </div>

          {libraries && libraries.length > 1 && library && (
            <fieldset className="grid">
              <legend className="text-muted-foreground mb-2 px-1 text-xs font-semibold uppercase">
                {t("web.books.app.library.choose")}
              </legend>
              <div className="bg-muted divide-border grid divide-y overflow-hidden rounded-xl">
                {libraries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={entry.id === library.id}
                    onClick={() => chooseBooksAppLibrary(entry.id)}
                    className="flex min-h-12 items-center justify-between gap-3 px-4 text-start text-[0.95rem]"
                  >
                    <span dir="auto" className="truncate">
                      {entry.name}
                    </span>
                    {entry.id === library.id && (
                      <Check aria-hidden="true" className="text-primary size-5 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <div className="bg-muted divide-border grid divide-y overflow-hidden rounded-xl">
            <SheetRow to="/profiles" icon={<Users aria-hidden="true" className="size-5" />}>
              {t("web.shell.sidebar.switchProfile")}
            </SheetRow>
            <SheetRow
              to={backToSilo}
              icon={<LogOut aria-hidden="true" className="size-5 rtl:-scale-x-100" />}
            >
              {t("web.books.app.backToSilo")}
            </SheetRow>
          </div>
        </div>
      </BooksSheet>
    </>
  );
}

function SheetRow({ to, icon, children }: { to: string; icon: React.ReactNode; children: string }) {
  return (
    <Link to={to} className="flex min-h-12 items-center gap-3 px-4 text-[0.95rem]">
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1">{children}</span>
      <ChevronRight aria-hidden="true" className="text-muted-foreground size-4 rtl:rotate-180" />
    </Link>
  );
}

function ProfileAvatar({
  name,
  src,
  className,
}: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  return (
    <Avatar className={cn("shrink-0", className)}>
      {src ? <AvatarImage src={src} alt="" /> : null}
      <AvatarFallback className="bg-primary text-primary-foreground text-xs font-bold">
        {getInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
