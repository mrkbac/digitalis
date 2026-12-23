// SPDX-License-Identifier: MPL-2.0

import { useEffect, useSyncExternalStore } from "react";

import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { tailscaleServer } from "@digitalis/suite-base/util/tailscaleServer";

import { TailscaleBackend } from "./TailscaleBackend";
import type { SessionStatus } from "./worker";

let status: SessionStatus | undefined;
let account: TailscaleBackend | undefined;
const listeners = new Set<() => void>();

function update(next: SessionStatus) {
  status = next;
  if (next.state === "LoggedOut") {
    account?.dispose();
    account = undefined;
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Starts the origin's shared node, if not already running: the menu, device list and warm-up use it */
export function startTailscale(): void {
  if (account && !status?.error) {
    return;
  }
  account?.dispose();
  try {
    account = new TailscaleBackend(update, getServer());
    update({ state: "Starting", peers: [] });
  } catch {
    account = undefined;
    update({ state: "Failed", error: "tailscaleFailed", peers: [] });
  }
}

// Leaves the old server's node running for connections that are still open; they own their port.
tailscaleServer.subscribe(() => {
  if (status) {
    account?.dispose();
    account = undefined;
    startTailscale();
  }
});

function logout() {
  account?.logout();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = () => status;
const getServer = () => tailscaleServer.getState().server;

export function useTailscaleAccount({ watchPeers = false } = {}): {
  status: SessionStatus | undefined;
  /** Origin of the Headscale server; undefined for Tailscale's own */
  server: string | undefined;
  start: () => void;
  logout: () => void;
} {
  const server = useSyncExternalStore(tailscaleServer.subscribe, getServer);
  const current = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (!watchPeers || current?.state !== "Running") {
      return;
    }
    // Peer-only presence changes can arrive between net-map notifications.
    const refresh = () => {
      if (!document.hidden) {
        account?.refreshPeers();
      }
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [watchPeers, current?.state]);
  return { status: current, server, start: startTailscale, logout };
}

/** A player owns its port. Closing a source leaves the profile menu signed in. */
export async function prepareTailscaleTransport(signal: AbortSignal): Promise<TailscaleBackend> {
  signal.throwIfAborted();
  return await new Promise<TailscaleBackend>((resolve, reject) => {
    const backend = new TailscaleBackend((next) => {
      if (settled) {
        return;
      }
      if (next.state === "Running" && !next.error) {
        finish();
        resolve(backend);
      } else if (
        next.error ||
        next.state === "NeedsLogin" ||
        next.state === "LoggedOut" ||
        next.state === "NeedsMachineAuth"
      ) {
        fail(
          new Error(
            sharedI18nObject.t(
              next.error ? `openDialog:${next.error}` : "openDialog:tailscaleProfileLogin",
              { context: getServer() ? "headscale" : undefined },
            ),
          ),
        );
      }
    }, getServer());
    const abort = () => {
      fail(new Error("Connection cancelled"));
    };
    const timeout = setTimeout(() => {
      fail(new Error(sharedI18nObject.t("openDialog:tailscaleFailed")));
    }, 30000);
    signal.addEventListener("abort", abort, { once: true });
    let settled = false;
    function finish() {
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
    function fail(error: Error) {
      if (settled) {
        return;
      }
      finish();
      backend.dispose();
      reject(error);
    }
  });
}
