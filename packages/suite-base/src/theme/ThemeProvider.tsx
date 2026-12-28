// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as React from "react";
import { createContext, useContext, useLayoutEffect, useMemo } from "react";

import { PopupPlaceProvider, usePopupPlace } from "@digitalis/suite-base/ui/shared";
import { darken, ThemeContextProvider, themes, useTheme } from "@digitalis/theme";
import "@digitalis/theme/src/theme.css";

/** Carries document ownership across built-in panels with separate React roots. */
export const ThemeDocumentContext = createContext<Document | undefined>(undefined);

// No document while the panel guide is pre-rendered (staticDocs.build.tsx); effects don't run there.
const pageDocument = typeof document === "undefined" ? undefined : document;

export default function ThemeProvider({
  children,
  isDark,
  ownerDocument: explicitDocument,
}: React.PropsWithChildren<{
  isDark: boolean;
  ownerDocument?: Document;
}>): React.ReactElement | null {
  const inheritedDocument = useContext(ThemeDocumentContext);
  const ownerDocument = explicitDocument ?? inheritedDocument ?? pageDocument;
  // Nested panel themes style their subtree; the outer theme owns document/PWA chrome.
  // While pre-rendering there is no document, but the page is the same one the browser hydrates.
  const ownsDocument = inheritedDocument == undefined || inheritedDocument !== ownerDocument;
  const theme = themes[isDark ? "dark" : "light"];
  const outerTheme = useTheme();
  // Before the first paint, so that no frame shows the other theme
  useLayoutEffect(() => {
    if (!ownsDocument || ownerDocument == undefined) {
      return;
    }
    // Selects the variables of theme.css; CodeEditor reads it too
    ownerDocument.documentElement.setAttribute("data-color-mode", isDark ? "dark" : "light");

    // remove styles set to prevent browser flash on init
    ownerDocument.querySelector("#loading-styles")?.remove();
  }, [isDark, ownerDocument, ownsDocument]);

  useLayoutEffect(() => {
    if (!ownsDocument || ownerDocument == undefined) {
      return;
    }
    // Match the app bar, which the installed PWA draws in the title bar next to the browser's
    // own controls. index.html ships one tag per prefers-color-scheme so the first paint is right;
    // set them all, since the app's theme setting can differ from the OS scheme.
    const metas = [...ownerDocument.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    if (metas.length === 0) {
      const meta = ownerDocument.createElement("meta");
      meta.name = "theme-color";
      ownerDocument.head.appendChild(meta);
      metas.push(meta);
    }
    const appBar = theme.palette.appBar.main;
    // A dialog's backdrop (black at 0.4, see ui/Dialog.css) dims the app bar when it covers it; dim
    // the title bar controls with it. Only a backdrop reaching the top of the window counts: a
    // full-page dialog that starts below the app bar leaves the app bar, and so the title bar, as
    // is. Menus and popovers have no backdrop and leave the color alone.
    const dimmed = darken(appBar, 0.4);
    const update = () => {
      const backdrops = ownerDocument.querySelectorAll<HTMLElement>(".ui-Backdrop");
      // A closing dialog's backdrop fades out before it is removed: undim right away.
      const covered = [...backdrops].some(
        (el) =>
          !el.hasAttribute("data-ending-style") &&
          // A closed dialog that stays in the page
          el.closest("[hidden]") == undefined &&
          el.getBoundingClientRect().top <= 0,
      );
      const content = covered ? dimmed : appBar;
      for (const meta of metas) {
        meta.content = content;
      }
    };
    update();
    // Dialogs open, close, and change size or place (e.g. a dialog switching between a popup
    // and a full page); re-check at most once a frame.
    let frame: number | undefined;
    const ownerWindow = ownerDocument.defaultView ?? window;
    const schedule = () => {
      frame ??= ownerWindow.requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    };
    // Only modals (portaled to body) carry visible backdrops. Watching just them, not the whole
    // app, keeps playback (scrubber, panels) from re-running this every frame.
    const modalObserver = new ownerWindow.MutationObserver(schedule);
    const observeModals = () => {
      modalObserver.disconnect();
      for (const child of ownerDocument.body.children) {
        if (child.querySelector(".ui-Backdrop") != undefined) {
          modalObserver.observe(child, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style", "hidden", "data-ending-style"],
          });
        }
      }
    };
    observeModals();
    const bodyObserver = new ownerWindow.MutationObserver(() => {
      observeModals();
      schedule();
    });
    bodyObserver.observe(ownerDocument.body, { childList: true });
    return () => {
      bodyObserver.disconnect();
      modalObserver.disconnect();
      if (frame != undefined) {
        ownerWindow.cancelAnimationFrame(frame);
      }
    };
  }, [theme, ownerDocument, ownsDocument]);

  const isNested = !ownsDocument && theme !== outerTheme;
  const container = ownerDocument === pageDocument ? undefined : ownerDocument?.body;
  const outerMode = usePopupPlace().mode;
  const mode = ownsDocument ? undefined : isNested ? theme.name : outerMode;
  const popupPlace = useMemo(() => ({ container, mode }), [container, mode]);

  return (
    <ThemeDocumentContext.Provider value={ownerDocument}>
      <ThemeContextProvider value={theme}>
        <PopupPlaceProvider value={popupPlace}>
          {ownsDocument ? (
            children
          ) : (
            // Also where the theme is the outer one: a wrapper that comes and goes with the theme
            // would throw away the elements inside
            <div data-color-mode={theme.name} style={{ display: "contents" }}>
              {children}
            </div>
          )}
        </PopupPlaceProvider>
      </ThemeContextProvider>
    </ThemeDocumentContext.Provider>
  );
}
