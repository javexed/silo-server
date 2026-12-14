import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AArrowDown,
  AArrowUp,
  CaseSensitive,
  Check,
  ChevronLeft,
  Headphones,
  List,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Speech,
  Type,
  X,
} from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCatalogItemDetail } from "@/hooks/queries/catalogRead";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useScreenWakeLock } from "@/hooks/useScreenWakeLock";
import { useT, type MessageKey } from "@/i18n";
import { storage } from "@/utils/storage";
import { BOOKS_APP_HOME, booksAppHref, booksBookHref } from "@/lib/books/app";
import { hasEarlierEntry } from "@/lib/navigationHistory";
import { cn } from "@/lib/utils";
import {
  formatReaderProgress,
  readerFileFormat,
  type FoliateBookReaderHandle,
  type ReaderSettings,
  type ReaderTheme,
} from "@/reader/FoliateBookReader";
import type { TOCItem } from "@/reader/readest/libs/document";
import BooksSheet from "../BooksSheet";
import "../booksApp.css";
import {
  BOOKS_READER_FONTS,
  BOOKS_READER_MARGINS,
  BOOKS_READER_PAGE,
  BOOKS_READER_SPACING,
  BOOKS_READER_TEXT_SIZES,
  BOOKS_READER_THEMES,
  fontOf,
  loadBooksReaderSettings,
  nearestChoice,
  saveBooksReaderSettings,
  stepTextSize,
  type BooksReaderFont,
  type BooksReaderMargins,
  type BooksReaderSpacing,
} from "./booksReaderSettings";
import { makeFontSizesRelative } from "./bookFontSizes";
import { chooseFile, FIXED_LAYOUT_FORMATS, readsInBooks } from "./booksFile";
import { megabytes } from "@/lib/books/bookFile";
import { useStreamedBook } from "./useStreamedBook";
import { useLocalBook } from "../offline/downloads";
import LocalBookReader from "./LocalBookReader";
import { nextSpeed, voiceName, voiceQuality } from "./readAloud";
import { minutesLeft, movedTooFar, tapAction, tapZone } from "./readerTaps";
import {
  isAppleTouchDevice,
  READ_ALOUD_STYLE,
  useReadAloud,
  type ReadAloudBook,
  type ServerVoiceOption,
  type ReadAloudView,
} from "./useReadAloud";

/** Only a page of the app may be where the reader goes back to. */
function backTarget(param: string | null, fallback: string): string {
  return param && param.startsWith(BOOKS_APP_HOME) && !param.startsWith("//") ? param : fallback;
}

/** The parts of foliate's `<foliate-view>` the reader listens to (vendor/foliate-js/view.js). */
type FoliateView = HTMLElement & {
  book?: { dir?: string; metadata?: { language?: string | string[] } };
  renderer?: HTMLElement;
};
type RelocateDetail = {
  fraction?: number;
  tocItem?: { label?: string; href?: string };
  time?: { section?: number };
};

type Where = {
  fraction: number | null;
  chapter: string;
  chapterHref: string;
  minutes: number | null;
};

const THEME_NAME: Record<ReaderTheme, MessageKey> = {
  light: "web.books.app.reader.theme.light",
  sepia: "web.books.app.reader.theme.sepia",
  dark: "web.books.app.reader.theme.dark",
};
const FONT_NAME: Record<BooksReaderFont, MessageKey> = {
  original: "web.books.app.reader.font.original",
  serif: "web.books.app.reader.font.serif",
  sans: "web.books.app.reader.font.sans",
};
const SPACING_NAME: Record<BooksReaderSpacing, MessageKey> = {
  compact: "web.books.app.reader.spacing.compact",
  normal: "web.books.app.reader.spacing.normal",
  relaxed: "web.books.app.reader.spacing.relaxed",
};
const MARGINS_NAME: Record<BooksReaderMargins, MessageKey> = {
  narrow: "web.books.app.reader.margins.narrow",
  normal: "web.books.app.reader.margins.normal",
  wide: "web.books.app.reader.margins.wide",
};

/**
 * Silo Books' reader: the book across the whole screen, as Apple Books has it.
 * A tap on the outer thirds turns the page, a tap in the middle shows the
 * controls (back, contents, themes and settings, and where you are), and a
 * swipe turns the page too. It reads with the same engine as the full site's
 * reader, unchanged, and saves the same reading progress; its settings are
 * its own, kept in this browser.
 */
export default function BooksReader({ offline = false }: { offline?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const { contentId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const libraryId = Number(searchParams.get("libraryId")) || undefined;
  const back = backTarget(
    searchParams.get("backTo"),
    offline ? booksAppHref("downloads") : booksBookHref(contentId, libraryId),
  );
  // A book downloaded to this device opens from there, with or without a connection.
  const local = useLocalBook(contentId);
  const detail = useCatalogItemDetail(
    offline || local.state !== "none" ? undefined : contentId || undefined,
    libraryId,
  );
  const item = detail.data;
  const file = useMemo(() => chooseFile(item?.versions ?? []), [item?.versions]);
  // Not on the device: fetched with its progress shown, then read the same way.
  const streamed = useStreamedBook(
    !local.book && local.state === "none" && item && readsInBooks(file)
      ? { contentId, title: item.title, file }
      : null,
  );
  const book = local.book ?? streamed.book;
  const title = local.book?.title ?? item?.title;
  useDocumentTitle(title ?? t("web.books.app.name"));
  useScreenWakeLock(true);

  const readerRef = useRef<FoliateBookReaderHandle>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [settings, setSettings] = useState<ReaderSettings>(loadBooksReaderSettings);
  const [controls, setControls] = useState(true);
  const [sheet, setSheet] = useState<"contents" | "settings" | "voice" | null>(null);
  const [toc, setToc] = useState<TOCItem[]>([]);
  const [where, setWhere] = useState<Where>({
    fraction: null,
    chapter: "",
    chapterHref: "",
    minutes: null,
  });
  const [scrub, setScrub] = useState<number | null>(null);
  const rtlRef = useRef(false);
  const [bookLang, setBookLang] = useState("");
  const getView = useCallback(
    () => surfaceRef.current?.querySelector<ReadAloudView>("foliate-view") ?? null,
    [],
  );
  const readAloudBook = useMemo<ReadAloudBook | null>(
    () =>
      book
        ? {
            contentId: book.contentId,
            fileId: book.fileId,
            title: book.title,
            authors: book.authors,
            cover: book.cover,
            lang: bookLang,
          }
        : null,
    [book, bookLang],
  );
  const readAloud = useReadAloud(getView, readAloudBook);
  const listening = readAloud.state !== "off";
  // Where a press on the page's margins started, to tell a tap from a swipe.
  const surfaceDownRef = useRef<{ x: number; y: number } | null>(null);

  const updateSettings = useCallback((next: Partial<ReaderSettings>) => {
    setSettings((current) => {
      const merged = { ...current, ...next };
      saveBooksReaderSettings(merged);
      return merged;
    });
  }, []);

  const leave = useCallback(() => {
    if (hasEarlierEntry()) void navigate(-1);
    else void navigate(back, { replace: true });
  }, [back, navigate]);

  const turn = useCallback((action: "prev" | "next") => {
    if (action === "next") readerRef.current?.next();
    else readerRef.current?.prev();
    setControls(false);
  }, []);

  // A tap at screen x: turn the page or show/hide the controls.
  const tapAt = useCallback(
    (x: number) => {
      const action = tapAction(tapZone(x, window.innerWidth), rtlRef.current);
      if (action === "controls") setControls((shown) => !shown);
      else turn(action);
    },
    [turn],
  );
  const tapAtRef = useRef(tapAt);
  useEffect(() => {
    tapAtRef.current = tapAt;
  }, [tapAt]);

  // The engine draws each part of the book in a frame of its own, whose clicks
  // never reach this page: listen in each frame as it loads. Taps on the
  // page's margins, outside the frames, come through the surface's onClick.
  const detachRef = useRef<(() => void) | null>(null);
  const handleReady = useCallback(({ toc: readyToc }: { toc: TOCItem[] }) => {
    setToc(readyToc);
    detachRef.current?.();
    const view = surfaceRef.current?.querySelector<FoliateView>("foliate-view");
    if (!view) return;
    rtlRef.current = view.book?.dir === "rtl";
    const language = view.book?.metadata?.language;
    setBookLang((Array.isArray(language) ? language[0] : language) ?? "");
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Pages slide as they turn, following the finger on a swipe.
      view.renderer?.setAttribute("animated", "");
    }
    const onRelocate = (event: Event) => {
      const relocated = (event as CustomEvent<RelocateDetail>).detail ?? {};
      setWhere({
        fraction: typeof relocated.fraction === "number" ? relocated.fraction : null,
        chapter: relocated.tocItem?.label?.trim() ?? "",
        chapterHref: relocated.tocItem?.href ?? "",
        minutes: minutesLeft(relocated.time?.section),
      });
    };
    const onLoad = (event: Event) => {
      const doc = (event as CustomEvent<{ doc?: Document }>).detail?.doc;
      if (!doc) return;
      makeFontSizesRelative(doc);
      const highlightStyle = doc.createElement("style");
      highlightStyle.textContent = READ_ALOUD_STYLE;
      doc.head?.append(highlightStyle);
      let down: { x: number; y: number } | null = null;
      doc.addEventListener("pointerdown", (e) => {
        down = { x: e.clientX, y: e.clientY };
      });
      doc.addEventListener("click", (e) => {
        const moved = movedTooFar(down, { x: e.clientX, y: e.clientY });
        down = null;
        if (e.defaultPrevented || moved || e.button !== 0) return;
        if ((e.target as Element | null)?.closest?.("a[href]")) return;
        if (doc.getSelection()?.toString()) return;
        const frame = doc.defaultView?.frameElement;
        tapAtRef.current((frame?.getBoundingClientRect().left ?? 0) + e.clientX);
      });
      doc.addEventListener("keydown", (e) => keyRef.current(e));
    };
    view.addEventListener("relocate", onRelocate);
    view.addEventListener("load", onLoad);
    detachRef.current = () => {
      view.removeEventListener("relocate", onRelocate);
      view.removeEventListener("load", onLoad);
    };
  }, []);
  useEffect(() => () => detachRef.current?.(), []);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (sheet || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const forward = rtlRef.current ? "ArrowLeft" : "ArrowRight";
      const backward = rtlRef.current ? "ArrowRight" : "ArrowLeft";
      if (e.key === forward || e.key === "PageDown" || (e.key === " " && !e.shiftKey)) {
        e.preventDefault();
        turn("next");
      } else if (e.key === backward || e.key === "PageUp" || (e.key === " " && e.shiftKey)) {
        e.preventDefault();
        turn("prev");
      } else if (e.key === "Escape") {
        setControls((shown) => !shown);
      }
    },
    [sheet, turn],
  );
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  }, [onKey]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, [role=slider]")) return;
      keyRef.current(e);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const page = BOOKS_READER_PAGE[settings.theme];
  const shown = controls || sheet !== null;
  const fraction = scrub ?? where.fraction;
  const percent = formatReaderProgress(fraction);
  const format = readerFileFormat(file);

  if (local.state === "loading") return null;
  if (!local.book && offline) {
    return <ReaderMessage title={t("web.books.app.offline.notDownloaded")} back={back} />;
  }
  if (!local.book && detail.isError && !item) {
    return (
      <ReaderMessage title={t("web.books.app.reader.loadFailed")} back={back}>
        <Button variant="secondary" onClick={() => void detail.refetch()}>
          {t("web.books.app.reader.retry")}
        </Button>
      </ReaderMessage>
    );
  }
  if (!book && streamed.failed) {
    return (
      <ReaderMessage title={t("web.books.app.reader.loadFailed")} back={back}>
        <Button variant="secondary" onClick={streamed.retry}>
          {t("web.books.app.reader.retry")}
        </Button>
      </ReaderMessage>
    );
  }
  if (!local.book && item && (!file || FIXED_LAYOUT_FORMATS.has(format))) {
    return (
      <ReaderMessage
        title={file ? t("web.books.app.reader.fixedLayout") : t("web.books.app.book.noFile")}
        back={back}
      >
        {file && (
          <Button asChild>
            <a href={`/reader/ebook/${encodeURIComponent(contentId)}`}>
              {t("web.books.app.reader.openInSilo")}
            </a>
          </Button>
        )}
      </ReaderMessage>
    );
  }

  return (
    <div
      className="books-reader fixed inset-0 flex flex-col overflow-hidden"
      data-theme={settings.theme}
      style={
        {
          background: page.background,
          color: page.foreground,
          "--books-reader-page": page.background,
        } as React.CSSProperties
      }
    >
      <div
        ref={surfaceRef}
        className={cn("books-reader-surface min-h-0 flex-1", listening && "is-listening")}
        style={
          {
            "--books-reader-bg": page.background,
            "--books-reader-fg": page.foreground,
          } as React.CSSProperties
        }
        onPointerDown={(e) => {
          surfaceDownRef.current = { x: e.clientX, y: e.clientY };
        }}
        onClick={(e) => {
          const moved = movedTooFar(surfaceDownRef.current, { x: e.clientX, y: e.clientY });
          surfaceDownRef.current = null;
          if (!moved) tapAt(e.clientX);
        }}
      >
        {book ? (
          <LocalBookReader ref={readerRef} book={book} settings={settings} onReady={handleReady} />
        ) : (
          <BookFetching progress={streamed.progress} />
        )}
      </div>

      {/* Turning the page without a pointer: buttons a screen reader and the keyboard reach. */}
      <div className="sr-only">
        <button type="button" onClick={() => turn("prev")}>
          {t("web.books.app.reader.previousPage")}
        </button>
        <button type="button" onClick={() => turn("next")}>
          {t("web.books.app.reader.nextPage")}
        </button>
        <button type="button" onClick={() => setControls((on) => !on)}>
          {shown ? t("web.books.app.reader.hideControls") : t("web.books.app.reader.showControls")}
        </button>
      </div>

      <header
        className={cn("books-reader-bar books-reader-top", shown ? "is-shown" : "is-hidden")}
        inert={!shown}
      >
        <button
          type="button"
          onClick={leave}
          aria-label={t("web.books.app.reader.back")}
          className="books-reader-icon"
        >
          <ChevronLeft aria-hidden="true" className="size-6 rtl:rotate-180" />
        </button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-semibold">{title}</p>
        <div className="flex">
          {readAloud.supported && (
            <button
              type="button"
              onClick={() => {
                if (!listening) readAloud.start();
                setControls(false);
              }}
              aria-label={t("web.books.app.reader.listen.start")}
              aria-pressed={listening}
              className="books-reader-icon"
            >
              <Headphones aria-hidden="true" className="size-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setSheet("contents")}
            aria-label={t("web.books.app.reader.contents")}
            className="books-reader-icon"
            disabled={toc.length === 0}
          >
            <List aria-hidden="true" className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => setSheet("settings")}
            aria-label={t("web.books.app.reader.appearance")}
            className="books-reader-icon"
          >
            <Type aria-hidden="true" className="size-5" />
          </button>
        </div>
      </header>

      <footer
        className={cn("books-reader-bar books-reader-bottom", shown ? "is-shown" : "is-hidden")}
        inert={!shown}
      >
        <input
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round((fraction ?? 0) * 1000)}
          disabled={where.fraction === null}
          aria-label={t("web.books.app.reader.position")}
          aria-valuetext={percent ?? undefined}
          className="books-reader-scrubber"
          onChange={(e) => setScrub(Number(e.target.value) / 1000)}
          onPointerUp={() => commitScrub()}
          onKeyUp={() => commitScrub()}
          onBlur={() => commitScrub()}
        />
        <p className="flex justify-between gap-3 text-xs opacity-70">
          <span className="truncate">{where.chapter}</span>
          <span className="shrink-0 tabular-nums">
            {scrub === null && where.minutes !== null
              ? t("web.books.app.reader.minutesLeft", { minutes: where.minutes })
              : percent}
          </span>
        </p>
      </footer>

      {/* While the controls are away, a faint line at the foot of the page says where you are. */}
      <p
        aria-hidden="true"
        className={cn("books-reader-whisper", (shown || listening) && "opacity-0")}
      >
        {where.minutes !== null
          ? t("web.books.app.reader.minutesLeft", { minutes: where.minutes })
          : percent}
      </p>

      {listening && (
        <ReadAloudPlayer readAloud={readAloud} raised={shown} onVoice={() => setSheet("voice")} />
      )}

      <BooksSheet
        open={sheet === "contents"}
        onOpenChange={(open) => setSheet(open ? "contents" : null)}
        title={t("web.books.app.reader.contents")}
        action={<SheetDone onClick={() => setSheet(null)} />}
      >
        <ContentsList
          toc={toc}
          current={where.chapterHref}
          onChoose={(href) => {
            readAloud.stop();
            readerRef.current?.goTo(href);
            setSheet(null);
            setControls(false);
          }}
        />
      </BooksSheet>

      <BooksSheet
        open={sheet === "settings"}
        onOpenChange={(open) => setSheet(open ? "settings" : null)}
        title={t("web.books.app.reader.appearance")}
        action={<SheetDone onClick={() => setSheet(null)} />}
      >
        <ReaderSettingsForm settings={settings} onChange={updateSettings} />
      </BooksSheet>

      <BooksSheet
        open={sheet === "voice"}
        onOpenChange={(open) => setSheet(open ? "voice" : null)}
        title={t("web.books.app.reader.listen.voice")}
        action={<SheetDone onClick={() => setSheet(null)} />}
      >
        <VoiceList
          serverVoices={readAloud.serverVoices}
          voices={readAloud.voices}
          chosen={readAloud.voice}
          onChoose={(voice) => {
            readAloud.setVoice(voice);
            setSheet(null);
          }}
        />
      </BooksSheet>
    </div>
  );

  function commitScrub() {
    if (scrub === null) return;
    const target = scrub;
    setScrub(null);
    readAloud.stop();
    void readerRef.current?.goToFraction(target);
  }
}

const SILENT_HINT_MS = 6000;

/**
 * On an iPhone or iPad, the first time the book is read aloud: a word that
 * the silent switch silences it (a page cannot tell where the switch is).
 */
function useSilentHint(playing: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!playing || !isAppleTouchDevice() || storage.get(storage.KEYS.BOOKS_APP_SILENT_HINT)) {
      return;
    }
    storage.set(storage.KEYS.BOOKS_APP_SILENT_HINT, "1");
    const show = window.setTimeout(() => setShown(true), 0);
    const hide = window.setTimeout(() => setShown(false), SILENT_HINT_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [playing]);
  return shown;
}

/** The small player while the book is read aloud: back, play or pause, on, speed, voice, stop. */
function ReadAloudPlayer({
  readAloud,
  raised,
  onVoice,
}: {
  readAloud: ReturnType<typeof useReadAloud>;
  raised: boolean;
  onVoice: () => void;
}) {
  const t = useT();
  const playing = readAloud.state === "playing";
  const speed = String(readAloud.rate);
  const silentHint = useSilentHint(playing && !readAloud.serverVoice);
  return (
    <div
      role="region"
      aria-label={t("web.books.app.reader.listen.start")}
      className={cn("books-reader-player", raised && "is-raised")}
    >
      {silentHint && (
        <p role="status" className="books-reader-player-hint">
          {t("web.books.app.reader.listen.silentHint")}
        </p>
      )}
      <button
        type="button"
        className="books-reader-icon"
        onClick={() => readAloud.stop()}
        aria-label={t("web.books.app.reader.listen.stop")}
      >
        <X aria-hidden="true" className="size-5" />
      </button>
      <button
        type="button"
        className="books-reader-icon"
        onClick={() => readAloud.skip(-1)}
        aria-label={t("web.books.app.reader.listen.previous")}
      >
        <SkipBack aria-hidden="true" className="size-5 rtl:rotate-180" />
      </button>
      <button
        type="button"
        className="books-reader-icon books-reader-play"
        onClick={() => (playing ? readAloud.pause() : readAloud.resume())}
        aria-label={
          playing ? t("web.books.app.reader.listen.pause") : t("web.books.app.reader.listen.play")
        }
      >
        {playing ? (
          <Pause aria-hidden="true" className="size-6" fill="currentColor" />
        ) : (
          <Play aria-hidden="true" className="size-6" fill="currentColor" />
        )}
      </button>
      <button
        type="button"
        className="books-reader-icon"
        onClick={() => readAloud.skip(1)}
        aria-label={t("web.books.app.reader.listen.next")}
      >
        <SkipForward aria-hidden="true" className="size-5 rtl:rotate-180" />
      </button>
      <button
        type="button"
        className="books-reader-icon books-reader-speed tabular-nums"
        onClick={() => readAloud.setRate(nextSpeed(readAloud.rate))}
        aria-label={t("web.books.app.reader.listen.speed", { speed })}
      >
        {t("web.books.app.reader.listen.speedValue", { speed })}
      </button>
      <button
        type="button"
        className="books-reader-icon"
        onClick={onVoice}
        aria-label={t("web.books.app.reader.listen.voice")}
      >
        <Speech aria-hidden="true" className="size-5" />
      </button>
    </div>
  );
}

/** A language tag's name in the reader's language: en-GB is British English. */
function languageName(tag: string): string {
  if (!tag) return "";
  try {
    return new Intl.DisplayNames([navigator.language], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

function VoiceList({
  serverVoices,
  voices,
  chosen,
  onChoose,
}: {
  serverVoices: ServerVoiceOption[];
  voices: SpeechSynthesisVoice[];
  chosen: string | null;
  onChoose: (voice: string | null) => void;
}) {
  const t = useT();
  const options: { id: string | null; name: string; detail?: string }[] = [
    { id: null, name: t("web.books.app.reader.listen.voiceBest") },
    // Silo's voices first: they play on with the screen locked and in Silent mode.
    ...serverVoices.map((voice) => ({
      id: voice.id,
      name: voice.name,
      detail: [t("web.books.app.reader.listen.siloVoice"), languageName(voice.lang)]
        .filter(Boolean)
        .join(" · "),
    })),
    ...voices.map((voice) => {
      const quality = voiceQuality(voice);
      const label =
        quality === "premium"
          ? t("web.books.app.reader.listen.premium")
          : quality === "enhanced"
            ? t("web.books.app.reader.listen.enhanced")
            : null;
      return {
        id: voice.voiceURI,
        name: voiceName(voice),
        detail: label ? `${label} · ${voice.lang}` : voice.lang,
      };
    }),
  ];
  return (
    <ul className="grid list-none pb-4">
      {options.map((option) => {
        const here = option.id === chosen;
        return (
          <li key={option.id ?? ""}>
            <button
              type="button"
              onClick={() => onChoose(option.id)}
              aria-pressed={here}
              className="border-border flex min-h-12 w-full items-center gap-3 border-b py-2 text-start text-[0.95rem]"
            >
              <span className="min-w-0 flex-1 truncate">{option.name}</span>
              {option.detail && (
                <span className="text-muted-foreground shrink-0 text-xs">{option.detail}</span>
              )}
              <Check
                aria-hidden="true"
                className={cn("text-primary size-4 shrink-0", !here && "invisible")}
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SheetDone({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-primary min-h-11 px-1 text-sm font-semibold"
    >
      {t("web.books.app.reader.done")}
    </button>
  );
}

/** The reader's page while the book comes from the server. */
function BookFetching({
  progress,
}: {
  progress: { received: number; total: number | null } | null;
}) {
  const t = useT();
  const fraction = progress?.total ? Math.min(1, progress.received / progress.total) : null;
  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-3 bg-white p-6 text-center text-sm text-neutral-500"
      role="status"
      aria-live="polite"
    >
      <span>
        {!progress
          ? t("web.reader.loading")
          : progress.total
            ? t("web.books.app.reader.fetching", {
                received: megabytes(progress.received),
                total: megabytes(progress.total),
              })
            : t("web.books.app.reader.fetchingUnknown", { received: megabytes(progress.received) })}
      </span>
      {fraction !== null && (
        <span className="h-1 w-48 overflow-hidden rounded-full bg-neutral-200">
          <span
            className="block h-full rounded-full bg-neutral-500"
            style={{ width: `${Math.round(fraction * 100)}%` }}
          />
        </span>
      )}
    </div>
  );
}

function ReaderMessage({
  title,
  back,
  children,
}: {
  title: string;
  back: string;
  children?: React.ReactNode;
}) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="books-app bg-background text-foreground grid min-h-dvh place-items-center px-6 text-center">
      <div className="grid max-w-sm justify-items-center gap-5">
        <h1 className="font-display text-xl font-bold tracking-tight">{title}</h1>
        <div className="flex flex-wrap justify-center gap-2">
          {children}
          <Button variant="secondary" onClick={() => void navigate(back, { replace: true })}>
            {t("web.books.app.reader.back")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ContentsList({
  toc,
  current,
  onChoose,
}: {
  toc: TOCItem[];
  current: string;
  onChoose: (href: string) => void;
}) {
  const entries = useMemo(() => flatten(toc), [toc]);
  return (
    <ul className="grid list-none pb-4">
      {entries.map((entry) => {
        const here = entry.href === current;
        return (
          <li key={`${entry.id}-${entry.href}`}>
            <button
              type="button"
              onClick={() => onChoose(entry.href)}
              aria-current={here ? "location" : undefined}
              className={cn(
                "border-border flex min-h-12 w-full items-center border-b py-2 text-start text-[0.95rem]",
                here && "text-primary font-semibold",
              )}
              style={{ paddingInlineStart: `${entry.depth}rem` }}
            >
              <span className="line-clamp-2">{entry.label.trim()}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function flatten(items: TOCItem[], depth = 0): (TOCItem & { depth: number })[] {
  return items.flatMap((item) => [{ ...item, depth }, ...flatten(item.subitems ?? [], depth + 1)]);
}

function ReaderSettingsForm({
  settings,
  onChange,
}: {
  settings: ReaderSettings;
  onChange: (next: Partial<ReaderSettings>) => void;
}) {
  const t = useT();
  const sizes = BOOKS_READER_TEXT_SIZES;
  const font = fontOf(settings.fontFamily);
  const spacing = nearestChoice(BOOKS_READER_SPACING, settings.lineHeight);
  const margins = nearestChoice(BOOKS_READER_MARGINS, settings.margin);
  return (
    <div className="grid gap-5 pb-5">
      <div className="bg-muted grid grid-cols-2 overflow-hidden rounded-xl">
        <button
          type="button"
          className="books-reader-size min-h-12 text-sm"
          aria-label={t("web.books.app.reader.textSmaller")}
          disabled={settings.fontSize <= sizes[0]}
          onClick={() => onChange({ fontSize: stepTextSize(settings.fontSize, -1) })}
        >
          <AArrowDown aria-hidden="true" className="mx-auto size-4" />
        </button>
        <button
          type="button"
          className="books-reader-size border-border min-h-12 border-s text-lg"
          aria-label={t("web.books.app.reader.textLarger")}
          disabled={settings.fontSize >= sizes[sizes.length - 1]!}
          onClick={() => onChange({ fontSize: stepTextSize(settings.fontSize, 1) })}
        >
          <AArrowUp aria-hidden="true" className="mx-auto size-6" />
        </button>
      </div>

      <fieldset className="grid gap-2">
        <legend className="text-muted-foreground mb-2 text-xs font-semibold uppercase">
          {t("web.books.app.reader.themes")}
        </legend>
        <div className="grid grid-cols-3 gap-3">
          {BOOKS_READER_THEMES.map((theme) => {
            const colours = BOOKS_READER_PAGE[theme];
            const chosen = settings.theme === theme;
            return (
              <button
                key={theme}
                type="button"
                aria-pressed={chosen}
                onClick={() => onChange({ theme })}
                className={cn(
                  "grid min-h-20 place-items-center gap-0.5 rounded-xl border-2 py-2",
                  chosen ? "border-primary" : "border-transparent",
                )}
                style={{ background: colours.background, color: colours.foreground }}
              >
                <CaseSensitive aria-hidden="true" className="size-7" />
                <span className="text-xs font-semibold">{t(THEME_NAME[theme])}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <Choice
        legend={t("web.books.app.reader.font")}
        options={Object.keys(BOOKS_READER_FONTS) as BooksReaderFont[]}
        value={font}
        label={(key) => t(FONT_NAME[key])}
        onChoose={(key) => onChange({ fontFamily: BOOKS_READER_FONTS[key] })}
      />
      <Choice
        legend={t("web.books.app.reader.lineSpacing")}
        options={Object.keys(BOOKS_READER_SPACING) as BooksReaderSpacing[]}
        value={spacing}
        label={(key) => t(SPACING_NAME[key])}
        onChoose={(key) => onChange({ lineHeight: BOOKS_READER_SPACING[key] })}
      />
      <Choice
        legend={t("web.books.app.reader.margins")}
        options={Object.keys(BOOKS_READER_MARGINS) as BooksReaderMargins[]}
        value={margins}
        label={(key) => t(MARGINS_NAME[key])}
        onChoose={(key) => onChange({ margin: BOOKS_READER_MARGINS[key] })}
      />

      <label className="bg-muted flex min-h-12 items-center justify-between gap-3 rounded-xl px-4 text-sm">
        {t("web.books.app.reader.scrolling")}
        <Switch
          checked={settings.flow === "scrolled"}
          onCheckedChange={(on) => onChange({ flow: on ? "scrolled" : "paginated" })}
        />
      </label>
    </div>
  );
}

/** A row of options of which one is chosen, as iOS's segmented controls. */
function Choice<K extends string>({
  legend,
  options,
  value,
  label,
  onChoose,
}: {
  legend: string;
  options: K[];
  value: K;
  label: (key: K) => string;
  onChoose: (key: K) => void;
}) {
  return (
    <fieldset>
      <legend className="text-muted-foreground mb-2 text-xs font-semibold uppercase">
        {legend}
      </legend>
      <div className="books-segments">
        {options.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === value}
            onClick={() => onChoose(key)}
            className="books-segment min-h-9 text-sm"
          >
            {label(key)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
