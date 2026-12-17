// SPDX-License-Identifier: MPL-2.0

import { useMediaQuery } from "@mui/material";
import { useEffect, useRef } from "react";

// The theme's breakpoints.down("sm") (599.95px), written out: not every tree has a ThemeProvider.
const NARROW_QUERY = "(max-width: 599.95px), (max-height: 499.95px) and (pointer: coarse)";

/**
 * Whether the window is too small for tiled panels: a phone (either way round), or a desktop
 * window made narrow. The app then shows one panel at a time and sidebars as pages over the
 * panels. A short desktop window (devtools docked) and tablets keep tiles.
 */
export function useNarrowWindow(): boolean {
  return useMediaQuery(NARROW_QUERY, { noSsr: true });
}

/**
 * Paper of a dialog that a narrow window shows full screen (`fullScreen`). The theme's dialog paper
 * is inset, rounded and bordered; a page fills the window and keeps its controls clear of a notch
 * (viewport-fit=cover).
 */
export const NARROW_FULL_SCREEN_PAPER = {
  height: "100%",
  maxHeight: "none",
  borderRadius: 0,
  border: "none",
  padding:
    "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)",
  boxSizing: "border-box",
} as const;

type BackPage = { close: () => void };
/** Full-screen pages open with an entry in the history, oldest first. */
const backPages: BackPage[] = [];
/** History entries of pages closed some other way, still to be removed. */
let entriesToDrop = 0;
/** popstate events caused by removing those entries, not by Back. */
let ownPops = 0;
/** The URL to keep after removing entries: the app updates it (e.g. the playback time) meanwhile. */
let urlToKeep: string | undefined;

function onPopState(): void {
  if (ownPops > 0) {
    ownPops--;
  } else {
    // Back from the topmost page. The app rewrites the URL in place (replaceState), so the entry
    // Back landed on has an older URL: keep the one the page's entry had.
    // ponytail: only browsers with the Navigation API (Chrome, Android) can read it; elsewhere the
    // URL is the older one until the app next writes it.
    const nav = (window as { navigation?: Navigation }).navigation;
    const index = nav?.currentEntry?.index;
    urlToKeep =
      nav && index != undefined ? (nav.entries()[index + 1]?.url ?? undefined) : undefined;
    backPages.pop()?.close();
  }
  if (urlToKeep != undefined) {
    window.history.replaceState(window.history.state, "", urlToKeep);
    urlToKeep = undefined;
  }
  if (backPages.length === 0) {
    window.removeEventListener("popstate", onPopState);
  }
}

function dropEntries(): void {
  if (entriesToDrop === 0) {
    return;
  }
  // One traversal for all pages closed at once (e.g. a page and the page it opened from)
  urlToKeep = window.location.href;
  ownPops++;
  window.history.go(-entriesToDrop);
  entriesToDrop = 0;
}

/**
 * In a narrow window, Back (Android's back button or gesture, the browser's Back) closes a
 * full-screen page instead of leaving the app. While `open`, the page has its own history entry,
 * with the same URL; closing the page another way removes that entry again. Nested pages close
 * one at a time, topmost first.
 */
export function useBackCloses({ open, onClose }: { open: boolean; onClose: () => void }): void {
  const narrow = useNarrowWindow();
  const latestOnClose = useRef(onClose);
  latestOnClose.current = onClose;
  const active = open && narrow;

  useEffect(() => {
    if (!active) {
      return;
    }
    const page: BackPage = {
      close: () => {
        latestOnClose.current();
      },
    };
    if (backPages.length === 0) {
      window.addEventListener("popstate", onPopState);
    }
    backPages.push(page);
    window.history.pushState(window.history.state, "", window.location.href);
    return () => {
      const index = backPages.indexOf(page);
      if (index === -1) {
        return; // Closed by Back: its entry is gone already
      }
      backPages.splice(index, 1);
      entriesToDrop++;
      queueMicrotask(dropEntries);
    };
  }, [active]);
}
