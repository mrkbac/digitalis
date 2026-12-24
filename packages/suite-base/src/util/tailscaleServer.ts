// SPDX-License-Identifier: MPL-2.0

import { createStore } from "zustand";

const KEY = "lichtblick.tailscale.server";

/**
 * The origin of a Headscale server, or undefined if the address can't work: the page needs HTTPS,
 * and the Tailscale client always opens its WebSocket at `wss://<host>/ts2021`, without the port.
 */
export function parseTailscaleServer(address: string): string | undefined {
  const text = address.trim();
  try {
    const url = new URL(text.includes("://") ? text : `https://${text}`);
    return url.protocol === "https:" && url.href === `${url.origin}/` && url.port === ""
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

function load(): string | undefined {
  try {
    return parseTailscaleServer(localStorage.getItem(KEY) ?? "");
  } catch {
    return undefined;
  }
}

type TailscaleServerStore = {
  /** Origin of the Headscale server; undefined for Tailscale's own */
  server: string | undefined;
  setServer: (server: string | undefined) => void;
};

/** Which control server this browser joins. Kept out of layouts, links and exports: it's private. */
export const tailscaleServer = createStore<TailscaleServerStore>()((set) => ({
  server: load(),
  setServer: (server) => {
    set({ server });
    try {
      if (server == undefined) {
        localStorage.removeItem(KEY);
      } else {
        localStorage.setItem(KEY, server);
      }
    } catch {
      // Not persisted (e.g. storage disabled); the setting still applies to this session.
    }
  },
}));
