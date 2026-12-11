import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

import { useT } from "@/i18n";
import {
  getLocalProgress,
  newerProgress,
  saveLocalProgress,
  type LocalProgress,
} from "@/lib/books/offlineStore";
import { RemoteBookFile } from "@/lib/books/remoteBookFile";
import { sendProgress } from "../offline/sendProgress";
import type { ReaderBook } from "./useStreamedBook";
import {
  fetchEbookReaderProgress,
  normalizeReaderSettings,
  progressFromRelocate,
  readerMimeType,
  readerRendererAttributes,
  readerStyles,
  restoreProgressTarget,
  type FoliateBookReaderHandle,
  type ReaderSettings,
} from "@/reader/FoliateBookReader";
import { DocumentLoader, type BookDoc, type TOCItem } from "@/reader/readest/libs/document";

type FoliateView = HTMLElement & {
  open: (book: BookDoc) => Promise<void>;
  close?: () => void;
  init: (options: { lastLocation: string }) => Promise<void>;
  /** Set at each relocate; unset until the engine has placed a page. */
  lastLocation?: unknown;
  goToFraction: (fraction: number) => Promise<void>;
  goTo?: (href: string) => void;
  next?: () => void;
  prev?: () => void;
  renderer?: HTMLElement & { setStyles?: (css: string) => void; render?: () => Promise<void> };
};

export type LocalBookReaderHandle = Pick<
  FoliateBookReaderHandle,
  "next" | "prev" | "goTo" | "goToFraction"
>;

/** How long opening waits for the server's place in the book before using this device's. */
const SERVER_PROGRESS_WAIT_MS = 2500;

async function serverProgress(contentId: string) {
  if (!navigator.onLine) return null;
  const timeout = new Promise<null>((resolve) =>
    window.setTimeout(() => resolve(null), SERVER_PROGRESS_WAIT_MS),
  );
  return Promise.race([fetchEbookReaderProgress(contentId).catch(() => null), timeout]);
}

/**
 * The reader for a book downloaded to this device: the same engine as the
 * full site's reader (reader/FoliateBookReader.tsx) and its styles, on the
 * stored file, so it opens with no connection. The place reached is kept on
 * this device at every page and sent to the server when it can be; it opens
 * at the newer of this device's place and the server's.
 */
/** How long a saved place may take to open, and to be placed, before the percentage is used. */
const RESTORE_WAIT_MS = 4000;
const PLACED_WAIT_MS = 1500;

/** Whether the engine has said where it is, or says so in time. */
function placed(view: FoliateView, ms: number): Promise<boolean> {
  if (view.lastLocation) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (value: boolean) => {
      window.clearTimeout(timer);
      view.removeEventListener("relocate", onRelocate);
      resolve(value);
    };
    const onRelocate = () => done(true);
    const timer = window.setTimeout(() => done(Boolean(view.lastLocation)), ms);
    view.addEventListener("relocate", onRelocate);
  });
}

/** Whether the promise settles without error in time. */
function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(false), ms);
    promise.then(
      () => {
        window.clearTimeout(timer);
        resolve(true);
      },
      () => {
        window.clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

const LocalBookReader = forwardRef<
  LocalBookReaderHandle,
  {
    book: ReaderBook;
    settings: ReaderSettings;
    onReady?: (state: { toc: TOCItem[] }) => void;
  }
>(function LocalBookReader({ book, settings, onReady }, ref) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const settingsRef = useRef(settings);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      next: () => viewRef.current?.next?.(),
      prev: () => viewRef.current?.prev?.(),
      goTo: (href: string) => viewRef.current?.goTo?.(href),
      goToFraction: async (fraction: number) => {
        await viewRef.current?.goToFraction(Math.min(1, Math.max(0, fraction)));
      },
    }),
    [],
  );

  const apply = useCallback((next: ReaderSettings) => {
    const renderer = viewRef.current?.renderer;
    if (!renderer) return;
    const normalized = normalizeReaderSettings(next);
    const attributes = readerRendererAttributes(normalized);
    renderer.setStyles?.(readerStyles(normalized));
    renderer.setAttribute("gap", attributes.gap);
    renderer.setAttribute("margin", attributes.margin);
    renderer.setAttribute("max-inline-size", attributes.maxInlineSize);
    renderer.setAttribute("max-column-count", attributes.maxColumnCount);
    if (attributes.flow) renderer.setAttribute("flow", attributes.flow);
    else renderer.removeAttribute("flow");
    void renderer.render?.();
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
    apply(settings);
  }, [apply, settings]);

  useEffect(() => {
    let cancelled = false;
    let view: FoliateView | null = null;
    let doc: (BookDoc & { destroy?: () => void }) | null = null;
    let saveTimer: number | null = null;
    let pending: LocalProgress | null = null;
    setLoading(true);
    setFailed(false);

    const flush = () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = null;
      const entry = pending;
      pending = null;
      if (!entry) return;
      void saveLocalProgress(entry)
        .then(() => sendProgress(entry))
        .catch(() => undefined);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };

    async function open() {
      try {
        // A book read in pieces is handed over as it is: it reads like a File.
        const remote = book.file instanceof RemoteBookFile ? book.file : null;
        const file = remote
          ? (remote as unknown as File)
          : new File([book.file as Blob], book.fileName, {
              type: book.file.type || readerMimeType(book.format),
            });
        const [{ book: opened }, local, server] = await Promise.all([
          new DocumentLoader(file).open(),
          getLocalProgress(book.profileId, book.contentId).catch(() => undefined),
          serverProgress(book.contentId),
        ]);
        doc = opened as BookDoc & { destroy?: () => void };
        if (cancelled) return;
        await import("foliate-js/view.js");
        if (cancelled) return;
        view = document.createElement("foliate-view") as FoliateView;
        viewRef.current = view;
        containerRef.current?.replaceChildren(view);
        view.addEventListener("external-link", (event: Event) => {
          // Only web links open, in a new tab without an opener (as the full site's reader).
          event.preventDefault();
          const href = (event as CustomEvent<{ href?: unknown }>).detail?.href;
          if (typeof href !== "string") return;
          try {
            const scheme = new URL(href).protocol;
            if (scheme === "http:" || scheme === "https:") {
              window.open(href, "_blank", "noopener,noreferrer");
            }
          } catch {
            // not a URL
          }
        });
        let ready = false;
        view.addEventListener("relocate", (event: Event) => {
          if (!ready) return;
          const progress = progressFromRelocate(
            (event as CustomEvent<Parameters<typeof progressFromRelocate>[0]>).detail,
            book.fileId,
          );
          if (!progress) return;
          pending = {
            key: book.key,
            profileId: book.profileId,
            contentId: book.contentId,
            fileId: book.fileId,
            location: progress.location,
            progress: progress.progress,
            updatedAt: new Date().toISOString(),
            synced: false,
          };
          if (saveTimer !== null) window.clearTimeout(saveTimer);
          saveTimer = window.setTimeout(flush, 800);
        });
        await view.open(opened);
        if (cancelled) return;
        onReady?.({ toc: opened.toc ?? [] });
        apply(settingsRef.current);

        const localPlace =
          local && local.fileId === book.fileId
            ? { file_id: local.fileId, location: local.location, progress: local.progress }
            : null;
        const serverPlace = server && server.file_id === book.fileId ? server : null;
        const use = newerProgress(local && localPlace ? local : null, serverPlace);
        const target = restoreProgressTarget(use === "local" ? localPlace : serverPlace);
        const place = use === "local" ? localPlace : serverPlace;
        // Some saved places open on nothing the engine can place (a cover
        // drawn as an SVG with no height): it then never says where it is and
        // the page stays blank. The book then opens at the saved percentage.
        const restored =
          target?.type === "location" &&
          (await settlesWithin(view.init({ lastLocation: target.location }), RESTORE_WAIT_MS)) &&
          (await placed(view, PLACED_WAIT_MS));
        if (cancelled) return;
        if (!restored) {
          if (target?.type === "fraction") await view.goToFraction(target.fraction);
          else await view.goToFraction(place?.progress ?? 0);
        }
        if (cancelled) return;
        ready = true;
        setLoading(false);
        // The rest of the book comes now, behind any page asked for.
        remote?.fill();
      } catch {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      }
    }

    void open();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
      view?.close?.();
      view?.remove();
      if (viewRef.current === view) viewRef.current = null;
      doc?.destroy?.();
    };
  }, [apply, book, onReady]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-white text-neutral-950">
      <div ref={containerRef} className="h-full w-full" />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-white text-sm text-neutral-500">
          {t("web.reader.loading")}
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-white p-6 text-center text-sm text-neutral-500">
          {t("web.books.app.reader.loadFailed")}
        </div>
      )}
    </div>
  );
});

export default LocalBookReader;
