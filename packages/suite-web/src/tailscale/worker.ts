// SPDX-License-Identifier: MPL-2.0

import "@ai-ecoverse/wasm-tailscale/wasm_exec.js";
import { loadZstdDecompress } from "@digitalis/mcap-support/src/zstd";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";

import type { IPN } from "./ipnTypes";
import { openProfile, forgetProfile } from "./profile";
import { attachStream } from "./stream";

declare const TAILSCALE_WASM_ASSET: string;
/** Unpacked, in bytes */
declare const TAILSCALE_WASM_SIZE: number;

export type SessionStatus = {
  state: string;
  // name is a dialable DNS name or IP; label is the optional display-only hostname.
  peers: { name: string; label?: string; online?: boolean }[];
  login?: string;
  /** Login name of the signed-in Tailscale user */
  user?: string;
  error?:
    | "tailscaleFailed"
    | "tailscaleStorageError"
    | "tailscaleServerUnreachable"
    | "tailscaleServerCors"
    | "tailscaleServerInvalid"
    | "tailscaleServerNoAnswer"
    | "tailscaleServerLoginOrigin";
};
export type Command =
  | "refreshPeers"
  | "start"
  | "release"
  | "logout"
  | { port: MessagePort }
  /** The answer to "secret"; undefined where the page can't store a key either */
  | { secret: ArrayBuffer | undefined };
/** "secret" asks for `getPageSecret`. */
export type WorkerMessage = SessionStatus | "secret";
const scope = self as unknown as SharedWorkerGlobalScope;
// TailscaleBackend names the worker "lichtblick-tailscale[ <origin of a Headscale server>]"
const server = scope.name.split(" ")[1];
const clients = new Map<MessagePort, Set<AbortController>>();
let status: SessionStatus = { state: "Starting", peers: [] };
let started = false;
let signedOut = false;
let signingOut: Promise<void> | undefined;
let node: IPN | undefined;
let profile: Awaited<ReturnType<typeof openProfile>> | undefined;
let nodeState = "";
/** `asked` are the pages that can still answer. */
let secretRequest: (PromiseWithResolvers<ArrayBuffer> & { asked: Set<MessagePort> }) | undefined;
// Bumped on each (re)start; callbacks of a replaced Go runtime see a newer value and go quiet.
let generation = 0;
// How long a Headscale server may take from the node's start to a sign-in page or a connection
const SERVER_TIMEOUT_MS = 20000;
const RETIRE_DELAY_MS = 500;
let noAnswerTimer: ReturnType<typeof setTimeout> | undefined;

function abortStreams() {
  for (const streams of clients.values()) {
    for (const stream of streams) {
      stream.abort();
    }
  }
}

function update(change: Partial<SessionStatus>) {
  status = { ...status, ...change };
  // Pages fail their sockets on these states without telling the worker; free paused streams.
  if (status.state === "LoggedOut" || status.state === "NeedsLogin" || status.error) {
    abortStreams();
  }
  for (const client of clients.keys()) {
    client.postMessage(status);
  }
}

// Report Running only once the node's identity is saved; a later flush (Retry) clears the error.
function confirmRunning() {
  void profile?.flush().then(
    () => {
      if (!signedOut && nodeState === "Running") {
        update({
          state: "Running",
          user: profile?.userName(),
          login: undefined,
          error: undefined,
        });
      }
    },
    () => {
      update({ error: "tailscaleStorageError" });
    },
  );
}

function updatePeers(json: string, source: "netmap" | "status") {
  const map = JSON.parse(json) as {
    peers?: { name?: string; dnsName?: string; addresses?: string[]; online?: boolean }[];
  };
  const peers = (map.peers ?? []).flatMap((peer) => {
    // Net maps use name for DNS. In a status snapshot name is only the OS hostname.
    const dnsName = ((source === "netmap" ? peer.name : peer.dnsName) ?? "").replace(/\.$/, "");
    const name = dnsName || peer.addresses?.[0];
    const label = source === "status" && !dnsName ? peer.name : undefined;
    return name ? [{ name, label, online: peer.online }] : [];
  });
  update({ peers });
}

function expectAnswer() {
  if (!server) {
    return;
  }
  const gen = generation;
  clearTimeout(noAnswerTimer);
  noAnswerTimer = setTimeout(() => {
    if (!signedOut && gen === generation) {
      update({ error: "tailscaleServerNoAnswer" });
    }
  }, SERVER_TIMEOUT_MS);
}

/**
 * The node retries a server it can't talk to forever and reports nothing, so find out what is
 * wrong before starting it.
 */
async function checkServer(origin: string): Promise<SessionStatus["error"]> {
  // Any client version the server still accepts will do. Headscale only has a lower bound.
  const url = `${origin}/key?v=9999`;
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  } catch {
    // An opaque response has no use but tells a missing CORS header from a dead server.
    return await fetch(url, { mode: "no-cors", signal: AbortSignal.timeout(10000) }).then(
      () => "tailscaleServerCors",
      () => "tailscaleServerUnreachable",
    );
  }
  const key = (await response.json().catch(() => undefined)) as { publicKey?: string } | undefined;
  return response.ok && key?.publicKey ? undefined : "tailscaleServerInvalid";
}

/** Asks every page, also those that connect while waiting: one of them can close before it answers. */
async function requestPageSecret(): Promise<ArrayBuffer> {
  const request = { ...Promise.withResolvers<ArrayBuffer>(), asked: new Set(clients.keys()) };
  secretRequest = request;
  for (const client of request.asked) {
    client.postMessage("secret");
  }
  return await request.promise;
}

function noSecretFrom(client: MessagePort) {
  if (secretRequest?.asked.delete(client) === true && secretRequest.asked.size === 0) {
    secretRequest.reject(new Error("No page can store a key"));
    secretRequest = undefined;
  }
}

async function start() {
  const gen = ++generation;
  const stale = () => gen !== generation;
  try {
    profile = await openProfile(server, requestPageSecret);
  } catch {
    started = false; // let Retry try again once storage recovers
    update({ error: "tailscaleStorageError" });
    return;
  }
  const serverError = server ? await checkServer(server) : undefined;
  if (serverError) {
    // The user tells the menu that there is an identity to sign out of
    const user = profile.userName();
    profile.close();
    profile = undefined;
    started = false; // Retry checks again
    update({ error: serverError, user });
    return;
  }
  const [response, decompress] = await Promise.all([
    fetch(new URL(TAILSCALE_WASM_ASSET, scope.location.href)),
    loadZstdDecompress(),
  ]);
  if (!response.ok) {
    throw new Error("Unable to load Tailscale");
  }
  const go = new Go();
  const wasm = decompress(new Uint8Array(await response.arrayBuffer()), TAILSCALE_WASM_SIZE);
  const { instance } = await WebAssembly.instantiate(wasm, go.importObject);
  void go.run(instance).catch(() => {
    if (!stale()) {
      update({ error: "tailscaleFailed" });
    }
  });
  const ipn = newIPN({
    controlURL: server,
    ephemeral: false,
    hostname: `${APP_CONFIG.productName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-web`,
    logUpload: false,
    stateStorage: profile.storage,
  });
  if (ipn instanceof Error) {
    throw ipn;
  }
  node = ipn;
  expectAnswer();
  ipn.run({
    notifyState: (state) => {
      if (stale()) {
        return;
      }
      if (state === "Running" || state === "NeedsMachineAuth") {
        clearTimeout(noAnswerTimer);
      }
      nodeState = state;
      if (signedOut) {
        return;
      }
      if (state === "Running") {
        confirmRunning();
      } else {
        const hasAnswered =
          state === "NeedsMachineAuth" && status.error === "tailscaleServerNoAnswer";
        update({
          state,
          user: state === "NeedsLogin" ? undefined : profile?.userName(),
          error: hasAnswered ? undefined : status.error,
        });
        if (state === "NeedsLogin") {
          ipn.login();
        }
      }
    },
    notifyNetMap: (json) => {
      if (signedOut || stale()) {
        return;
      }
      updatePeers(json, "netmap");
    },
    notifyBrowseToURL: (login) => {
      if (signedOut || stale()) {
        return;
      }
      clearTimeout(noAnswerTimer);
      if (new URL(login).origin === (server ?? "https://login.tailscale.com")) {
        update({ login, error: undefined });
      } else {
        update({ error: server ? "tailscaleServerLoginOrigin" : "tailscaleFailed" });
      }
    },
    notifyPanicRecover: () => {
      if (!stale()) {
        update({ error: "tailscaleFailed" });
      }
    },
  });
}

async function logout() {
  signedOut = true;
  abortStreams();
  node?.logout();
  if (profile) {
    await profile.clear();
  } else {
    await forgetProfile(server);
  }
  profile?.close();
  update({
    state: "LoggedOut",
    peers: [],
    user: undefined,
    login: undefined,
    error: undefined,
  });
  scope.close();
}

scope.onconnect = ({ ports }) => {
  const client = ports[0]!;
  const streams = new Set<AbortController>();
  clients.set(client, streams);
  function release() {
    clients.delete(client);
    noSecretFrom(client);
    for (const stream of streams) {
      stream.abort();
    }
    client.close();
    if (clients.size === 0) {
      // A tab may immediately reopen the dialog. Finish writes before retiring the idle node.
      // An in-flight sign-out must finish deleting the identity first.
      void Promise.resolve(signingOut ?? profile?.flush())
        .catch(() => {})
        // Retry reconnects at once, but its connection can arrive after this release. It would be
        // stuck on a worker that closes.
        .then(async () => {
          await new Promise((resolve) => setTimeout(resolve, RETIRE_DELAY_MS));
        })
        .then(() => {
          if (clients.size === 0) {
            profile?.close();
            scope.close();
          }
        });
    }
  }
  client.addEventListener("close", release, { once: true });
  client.onmessage = ({ data }: MessageEvent<Command>) => {
    if (data === "release") {
      release();
    } else if (data === "logout") {
      // A failed identity deletion can be retried; streams stay closed via signedOut.
      signingOut ??= logout().catch(() => {
        signingOut = undefined;
        update({ error: "tailscaleStorageError" });
      });
    } else if (data === "refreshPeers") {
      if (status.state === "Running" && !signedOut) {
        const snapshot = node?.status();
        if (typeof snapshot === "string") {
          updatePeers(snapshot, "status");
        }
      }
    } else if (data === "start") {
      if (
        started &&
        (status.error === "tailscaleFailed" || status.error === "tailscaleServerLoginOrigin") &&
        !signedOut &&
        !signingOut
      ) {
        // The Go runtime exited or the node failed; nothing in it is reusable. Drop it and boot a
        // fresh one. IPN has no stop(), so a node that only recovered a panic lingers
        // (its callbacks muted, its profile closed) until this worker retires.
        abortStreams();
        node = undefined;
        nodeState = "";
        profile?.close();
        profile = undefined;
        started = false;
      }
      if (started) {
        if (node && !signedOut && !signingOut && status.error === "tailscaleServerNoAnswer") {
          // The node still tries every few seconds: only give the server more time.
          update({ error: undefined });
          expectAnswer();
        }
        client.postMessage(status);
        if (secretRequest) {
          secretRequest.asked.add(client);
          client.postMessage("secret");
        }
        if (node && status.error === "tailscaleStorageError") {
          confirmRunning();
        }
      } else {
        started = true;
        update({ error: undefined });
        void start().catch(() => {
          update({ error: "tailscaleFailed" });
          profile?.close();
          scope.close();
        });
      }
    } else if ("secret" in data) {
      if (data.secret) {
        secretRequest?.resolve(data.secret);
        secretRequest = undefined;
      } else {
        noSecretFrom(client);
      }
    } else if (node && !signedOut) {
      const abort = new AbortController();
      streams.add(abort);
      attachStream(node, data.port, abort, () => streams.delete(abort));
    } else {
      data.port.postMessage({
        type: "close",
        data: { code: 1008, reason: "Tailscale signed out", retryable: false },
      });
      data.port.close();
    }
  };
};
