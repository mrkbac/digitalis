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

/** A full-screen page and the index of its history entry, where the Navigation API tells it. */
type BackPage = { close: () => void; entry: number | undefined };
/** Full-screen pages open with an entry in the history, oldest first. */
const backPages: BackPage[] = [];
/** History entries of pages closed some other way, still to be removed. */
let entriesToDrop = 0;
/** popstate events caused by removing those entries, not by Back. */
let ownPops = 0;
/** The URL to keep after removing entries: the app updates it (e.g. the playback time) meanwhile. */
let urlToKeep: string | undefined;

/** The Navigation API, where the browser has it. */
function navigationApi(): Navigation | undefined {
  return (window as { navigation?: Navigation }).navigation;
}

function onPopState(): void {
  const nav = navigationApi();
  const current = nav?.currentEntry?.index;
  let closing: BackPage[] = [];
  if (ownPops > 0) {
    ownPops--;
    if (current != undefined) {
      settleEntries(current);
    }
  } else if (current == undefined) {
    // ponytail: without the Navigation API, every traversal counts as Back from the topmost page,
    // Forward included, and the URL stays the older one until the app next writes it.
    closing = backPages.splice(-1);
  } else {
    const top = backPages.at(-1)?.entry;
    if (top != undefined && current > top) {
      // Forward onto the entry of a page closed another way: back to the open page's entry
      ownPops++;
      window.history.go(top - current);
      return;
    }
    // Back, maybe several entries at once, from the topmost page's entry. The app rewrites the URL
    // in place (replaceState), so the entry Back landed on has an older URL: keep the one left.
    urlToKeep = top != undefined ? (nav!.entries()[top]?.url ?? undefined) : undefined;
    while ((backPages.at(-1)?.entry ?? -1) > current) {
      closing.push(backPages.pop()!);
    }
  }
  if (urlToKeep != undefined) {
    window.history.replaceState(window.history.state, "", urlToKeep);
    urlToKeep = undefined;
  }
  // After the URL is restored: closing may rewrite it (closing a source drops it from the URL)
  for (const page of closing) {
    page.close();
  }
  if (backPages.length === 0) {
    window.removeEventListener("popstate", onPopState);
  }
}

/**
 * After removing entries, the open pages are at or below the entry left. A page opened while a
 * closed page's entry was still to be removed (e.g. the Open screen closing as the workspace
 * shows) pushed above it, so the removal took that page's own entry: it now owns the one below.
 */
function settleEntries(current: number): void {
  let below = current + 1;
  for (let i = backPages.length - 1; i >= 0; i--) {
    const page = backPages[i]!;
    if (page.entry == undefined) {
      return;
    }
    below = Math.min(page.entry, below - 1);
    page.entry = below;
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
    if (backPages.length === 0) {
      window.addEventListener("popstate", onPopState);
    }
    window.history.pushState(window.history.state, "", window.location.href);
    const page: BackPage = {
      close: () => {
        latestOnClose.current();
      },
      entry: navigationApi()?.currentEntry?.index,
    };
    backPages.push(page);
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
