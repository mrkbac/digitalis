// SPDX-License-Identifier: MPL-2.0

import { createStore } from "zustand";

export const OPEN_TYPE = "licht-ws-proxy:open";
// Also sent by chrome-extension/content.js when the extension was reloaded or removed.
export const PROXY_MISSING_REASON = "WebSocket proxy extension unavailable";

/** Addresses the extension is connected to right now. */
export const relayedUrls = createStore<readonly string[]>(() => []);

// Set once a request finds no extension. Later ones on this page then connect directly, so the
// browser's "Insecure content → Allow" site setting still works without the extension.
export const proxyExtension = { isMissing: false };

/**
 * - `working`: the extension answered, its background part included
 * - `duplicate`: two copies answered, so each relays every message
 * - `needsReload`: it was updated or removed while this page was open
 * - `notResponding`: only the part in this page answered
 * - `notFound`: not installed, or added after this page loaded
 */
export type ProxyExtensionState =
  | "working"
  | "duplicate"
  | "needsReload"
  | "notResponding"
  | "notFound";

const ATTACH_TIMEOUT_MS = 900;
// After a stall of the page, the timer can run before an answer that already waits
const LATE_ANSWER_MS = 100;
// Starting a stopped service worker takes a moment
const RESPONSE_TIMEOUT_MS = 5000;

/**
 * Asks the proxy extension for a socket to an empty address. Every version answers that it
 * attached, then that the address is invalid, and connects to nothing.
 */
export async function checkProxyExtension(): Promise<ProxyExtensionState> {
  const { port1: port, port2 } = new MessageChannel();
  return await new Promise((resolve) => {
    let copies = 0;
    const finish = (state: ProxyExtensionState) => {
      clearTimeout(timeout);
      port.close();
      resolve(state);
    };
    let timeout = setTimeout(() => {
      timeout = setTimeout(() => {
        finish("notFound");
      }, LATE_ANSWER_MS);
    }, ATTACH_TIMEOUT_MS);
    port.onmessage = ({ data }: MessageEvent<{ ev: string; reason?: string }>) => {
      switch (data.ev) {
        case "attached":
          // All copies get the request at once, so they attach before the first background answers
          copies++;
          clearTimeout(timeout);
          timeout = setTimeout(() => {
            finish("notResponding");
          }, RESPONSE_TIMEOUT_MS);
          break;
        case "error":
          // An earlier request may have given up too soon, on a page that was busy
          proxyExtension.isMissing = false;
          finish(copies > 1 ? "duplicate" : "working");
          break;
        case "close":
          finish(data.reason === PROXY_MISSING_REASON ? "needsReload" : "notResponding");
          break;
      }
    };
    window.postMessage({ type: OPEN_TYPE, url: "" }, window.location.origin, [port2]);
  });
}

/** The Chrome Web Store serves desktop Chromium browsers only. */
export function canInstallProxyExtension(): boolean {
  const ua = navigator.userAgent;
  return /\b(Chrome|Chromium)\//.test(ua) && !/\b(Android|Mobile)\b/.test(ua);
}
