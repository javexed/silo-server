import { useSyncExternalStore } from "react";

import { BOOKS_APP, isBooksAppPath } from "@/lib/books/app";
import { linkAppManifest, linkedManifest } from "@/lib/installableApp";

/** The event a browser sends when the page's web app can be installed. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
  userChoice?: Promise<{ outcome: "accepted" | "dismissed" }>;
}

// The browser offers installation once per page, for the manifest the page
// links at that moment. The offer is kept with that manifest, so that the
// button only ever installs the app it names.
let offer: { event: BeforeInstallPromptEvent; manifest: string } | null = null;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

let listening = false;

/**
 * Starts keeping the browser's offers to install, and links an app's
 * manifest when the page was loaded inside the app. Called before the first
 * render: the browser decides what the page installs as early as that.
 */
export function initAppInstall(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const { pathname } = window.location;
  if (isBooksAppPath(pathname)) linkAppManifest(BOOKS_APP);
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keep the browser's own banner away: the app offers the button.
    event.preventDefault();
    offer = { event: event as BeforeInstallPromptEvent, manifest: linkedManifest() };
    changed();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    changed();
  });
}

/** Drops an offer the browser made for a manifest the page no longer links. */
export function forgetStaleInstallPrompt(): void {
  if (!offer || offer.manifest === linkedManifest()) return;
  offer = null;
  changed();
}

/**
 * Whether the browser offers to install the app of `manifest`, and the call
 * that asks it to. The offer is spent once asked, whatever the answer.
 */
export function useInstallPrompt(manifest: string): { available: boolean; install: () => void } {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => offer,
  );
  const available = current?.manifest === manifest;
  return {
    available,
    install: () => {
      if (!current || current.manifest !== manifest) return;
      offer = null;
      changed();
      void current.event.prompt().catch(() => {
        // The browser withdrew the offer; it sends another when it has one.
      });
    },
  };
}
