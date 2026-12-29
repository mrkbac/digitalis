// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useMemo, useSyncExternalStore } from "react";

// https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent (Chromium only)
type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
};

/** https://developer.mozilla.org/en-US/docs/Web/API/Navigator/install (Chromium 158, computers only) */
type InstallNavigator = Navigator & {
  install?: () => Promise<unknown>;
  getInstalledRelatedApps?: () => Promise<readonly unknown[]>;
};

let deferredPrompt: BeforeInstallPromptEvent | undefined;
/** The page may open the dialog itself, without waiting for `beforeinstallprompt`. */
let canInstallDirectly = false;
const listeners = new Set<() => void>();

const notify = () => {
  listeners.forEach((listener) => {
    listener();
  });
};
const setDeferredPrompt = (event: BeforeInstallPromptEvent | undefined) => {
  deferredPrompt = event;
  notify();
};

/**
 * `navigator.install` exists in a tab of an installed app too, where it offers to open the app. The
 * manifest lists the app as related to itself, so the browser can tell whether it is installed: only
 * under the address the build is made for, the canonical one.
 */
export async function checkDirectInstall(): Promise<void> {
  const { install, getInstalledRelatedApps } = navigator as InstallNavigator;
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  if (
    !install ||
    !getInstalledRelatedApps ||
    window.top !== window ||
    canonical == undefined ||
    new URL(canonical).origin !== window.location.origin
  ) {
    return;
  }
  const installed = await getInstalledRelatedApps.call(navigator);
  canInstallDirectly = installed.length === 0;
  notify();
}

// Registered at import time: the browser fires this once, possibly before any component mounts.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // keep the browser's own mini-infobar from showing; we offer it in the menu
    setDeferredPrompt(event as BeforeInstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => {
    canInstallDirectly = false;
    setDeferredPrompt(undefined);
  });
  // Where it fails, the event above still offers the installation
  checkDirectInstall().catch(() => {});
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether this window is the installed app. */
export function isInstalledApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)")
      .matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Returns a function that shows the browser's "Install app" dialog, or undefined when the app
 * can't be installed right now (already installed, unsupported browser).
 */
export function useInstallPrompt(): (() => void) | undefined {
  const event = useSyncExternalStore(subscribe, () => deferredPrompt);
  const isDirect = useSyncExternalStore(subscribe, () => canInstallDirectly);
  const installed = isInstalledApp();
  return useMemo(() => {
    if (installed || !(isDirect || event)) {
      return undefined;
    }
    return () => {
      // the event can only prompt once; the browser fires a new one if the user dismisses it
      setDeferredPrompt(undefined);
      const browser = navigator as InstallNavigator;
      const prompt = browser.install ? browser.install() : event?.prompt();
      prompt?.catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.error("App installation failed", error);
        }
      });
    };
  }, [event, installed, isDirect]);
}
