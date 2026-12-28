// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";
import type { InstalledTopicConverter } from "@digitalis/suite-base/players/UserScriptPlayer/topicConverters";
import type { InstalledDataLoader } from "@digitalis/suite-base/types/Extensions";

import { BufferCourier } from "./bufferCourier";
import { FrameError, toFrameError } from "./frameError";
import FRAME_RUNTIME from "./frameRuntime.js?raw";
import { BufferAttachment, packForFrame } from "./packForFrame";

const log = Logger.getLogger(__filename);

/** What an extension registered: everything but its functions, which stay in the frame. */
export type Registrations = {
  panels: string[];
  converters: {
    fromSchemaName: string;
    toSchemaName: string;
    supportsLatestPerRenderTick?: boolean;
    panelSettings: Record<string, { defaultConfig?: unknown }>;
  }[];
  aliases: number;
  topicConverters: Omit<InstalledTopicConverter["converter"], "create">[];
  cameraModels: string[];
  loaders: {
    args: InstalledDataLoader["args"];
    /** The loader's code, when the extension gave an address only its frame can read */
    wasm?: ArrayBuffer;
  }[];
};

export type FrameMessage =
  | { type: "ready" }
  | { type: "activated"; registrations: Registrations; error?: FrameError }
  | { type: "error"; error: FrameError; isFatal: boolean }
  | { type: "done"; seq: number }
  | { type: "disposed" }
  | { type: "call"; method: string; args: unknown[]; id?: number }
  | { type: "result"; id: number; value?: unknown; error?: FrameError };

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob: data:",
  "style-src 'unsafe-inline' *",
  "worker-src blob: data:",
  "img-src * data: blob:",
  "media-src * data: blob:",
  "font-src * data:",
  "connect-src * data: blob:",
].join("; ");

const PAGE = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>html,body,#panel{height:100%;width:100%;margin:0;overflow:hidden}*{box-sizing:border-box}</style>
<body data-app-origin="${window.location.origin}"><div id="panel"></div>
<!-- Never loaded: webpack's "automatic" public path looks for a script with an http address -->
<script type="text/plain" src="https://extension.invalid/extension.js"></script>
<script>${FRAME_RUNTIME.replaceAll("</script", "<\\/script")}</script>`;

const MODE = process.env.NODE_ENV === "production" ? "production" : "development";

const storageKey = (extensionId: string) => `extension-storage.${extensionId}`;

function readStorage(extensionId: string): [string, string][] {
  return JSON.parse(localStorage.getItem(storageKey(extensionId)) ?? "[]") as [string, string][];
}

type StorageChange = [key?: string, value?: string];

/**
 * Running frames by extension: each has a copy of the storage, so that it can read it at once. All of
 * them get every change in the order it was stored, the one that made it as well (`isOwn`).
 */
const storageListeners = new Map<string, Set<(change: StorageChange, port: MessagePort) => void>>();

/** Applies a change the frame made to its storage; without a key it cleared everything. */
function updateStorage(extensionId: string, ...[key, value]: StorageChange): void {
  // Read again: other frames of the extension write to the same storage
  const entries = new Map(key == undefined ? [] : readStorage(extensionId));
  if (key != undefined) {
    entries.delete(key);
    if (value != undefined) {
      entries.set(key, value);
    }
  }
  localStorage.setItem(storageKey(extensionId), JSON.stringify([...entries]) ?? "[]");
}

/**
 * Most extensions bundle React. For one that takes it from the app, the frame gets React 18, which
 * such extensions were built for: they can't share the app's copy across the frame's border.
 */
async function loadReact(source: string) {
  if (!/["']react(-dom)?(\/[a-z-]+)?["']/.test(source)) {
    return undefined;
  }
  // The packages don't export these files, a relative path is the only way to them
  const [react, reactDom] = await Promise.all([
    import("../../../../node_modules/react-18/umd/react.production.min.js?raw"),
    import("../../../../node_modules/react-dom-18/umd/react-dom.production.min.js?raw"),
  ]);
  return { react: react.default, reactDom: reactDom.default };
}

/** How long a panel's own cleanup may take after the panel was removed */
const CLEANUP_TIMEOUT_MS = 1000;

/** Shared by all frames, so panels that show the same message share its copy */
let courier: BufferCourier | undefined;

export type ExtensionFrame = {
  iframe: HTMLIFrameElement;
  /** Post a message; large buffers in it take the fast way (see BufferCourier). */
  post: (message: Record<string, unknown>) => void;
  dispose: () => void;
  /** Dispose once the panel's own cleanup ran, out of sight. Only what it stores still counts. */
  cleanUpAndDispose: () => void;
};

export type ExtensionFrameOptions = {
  parent: HTMLElement;
  extensionId: string;
  source: string;
  /**
   * The extension ran in the frame. Called again when the browser restarted the frame, which it does
   * when the frame's element moves in the page: everything sent before is gone then.
   */
  onActivated: (registrations: Registrations, error: Error | undefined) => void;
  onMessage: (message: FrameMessage) => void;
  /** The frame can't go on. */
  onFailed: (error: Error) => void;
};

/**
 * Runs an extension's code in a frame with an opaque origin: no access to the app's page, storage or
 * session. The frame side is frameRuntime.js.
 */
export function createExtensionFrame(options: ExtensionFrameOptions): ExtensionFrame {
  const { parent, extensionId, source, onActivated, onMessage, onFailed } = options;
  const iframe = document.createElement("iframe");
  iframe.setAttribute(
    "sandbox",
    // allow-popups-to-escape-sandbox: a page opened from a panel is a normal page
    "allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals allow-forms allow-pointer-lock",
  );
  iframe.allow =
    "accelerometer; camera; clipboard-write; fullscreen; gamepad; geolocation; gyroscope; microphone";
  Object.assign(iframe.style, {
    border: "0",
    display: "block",
    height: "100%",
    width: "100%",
    // Otherwise "normal", and a frame whose scheme differs from its element is painted opaque
    colorScheme: "inherit",
  });
  iframe.srcdoc = PAGE;

  const react = loadReact(source);
  let channel: { port: MessagePort; courierFrame: number } | undefined;
  let connectedWindow: Window | undefined;
  let isActivated = false;
  let isCleaningUp = false;

  const onStorageChange = (change: StorageChange, from: MessagePort) => {
    channel?.port.postMessage({ type: "storage", change, isOwn: from === channel.port });
  };

  const disconnect = () => {
    storageListeners.get(extensionId)?.delete(onStorageChange);
    if (channel) {
      channel.port.close();
      courier?.closeFrame(channel.courierFrame);
      channel = undefined;
    }
  };

  const activate = async (port: MessagePort) => {
    const reactSources = await react;
    let listeners = storageListeners.get(extensionId);
    if (!listeners) {
      listeners = new Set();
      storageListeners.set(extensionId, listeners);
    }
    // A frame that was removed or restarted while React loaded
    if (channel?.port !== port) {
      return;
    }
    listeners.add(onStorageChange);
    port.postMessage({
      type: "activate",
      source,
      mode: MODE,
      storage: readStorage(extensionId),
      react: reactSources,
    });
  };

  const store = (port: MessagePort, change: StorageChange) => {
    let stored = change;
    try {
      updateStorage(extensionId, ...change);
    } catch (error) {
      log.error(`Extension ${extensionId} couldn't store "${change[0]}"`, error);
      // The frame goes back to the value it still has
      stored = [change[0], new Map(readStorage(extensionId)).get(change[0]!)];
    }
    for (const listener of storageListeners.get(extensionId) ?? []) {
      listener(stored, port);
    }
  };

  const dispose = () => {
    iframe.removeEventListener("load", connect);
    disconnect();
    iframe.remove();
  };

  const handleMessage = (port: MessagePort, message: FrameMessage) => {
    if (message.type === "call" && message.method === "storage") {
      store(port, message.args as StorageChange);
    } else if (isCleaningUp) {
      if (message.type === "disposed") {
        dispose();
      }
    } else if (message.type === "ready") {
      activate(port).catch((error: unknown) => {
        onFailed(error as Error);
      });
    } else if (message.type === "activated") {
      isActivated = true;
      onActivated(message.registrations, message.error && toFrameError(message.error));
    } else if (message.type === "error" && !isActivated) {
      onFailed(toFrameError(message.error));
    } else {
      onMessage(message);
    }
  };

  const connect = () => {
    disconnect();
    const frameWindow = iframe.contentWindow;
    // The browser gives a restarted frame a new window. The same one with a new document means that
    // the extension left the page we made, and what is there now must not get a connection.
    if (!frameWindow || frameWindow === connectedWindow) {
      iframe.remove();
      onFailed(new Error("The extension navigated away from its page"));
      return;
    }
    connectedWindow = frameWindow;
    isActivated = false;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }: MessageEvent<FrameMessage>) => {
      handleMessage(port1, data);
    };
    courier ??= new BufferCourier();
    const { frame, port: courierPort } = courier.openFrame();
    channel = { port: port1, courierFrame: frame };
    // "*": an opaque origin can't be named. The frame has only run our own page so far.
    frameWindow.postMessage(undefined, "*", [port2, courierPort]);
  };
  iframe.addEventListener("load", connect);
  parent.appendChild(iframe);

  return {
    iframe,
    post: (message) => {
      if (channel) {
        const { port, courierFrame } = channel;
        const { value, buffers } = packForFrame<Record<string, unknown>>(message, (view) =>
          courier!.send(view, courierFrame),
        );
        port.postMessage(
          buffers.length > 0
            ? ({ ...value, buffers } satisfies { buffers: BufferAttachment[] })
            : value,
        );
      }
    },
    dispose,
    cleanUpAndDispose: () => {
      const { body } = iframe.ownerDocument;
      // The panel's element is about to go, and the frame would restart if it was moved in any
      // other way. Browsers without moveBefore skip the cleanup.
      if (!isActivated || !channel || !iframe.isConnected || !("moveBefore" in body)) {
        dispose();
        return;
      }
      isCleaningUp = true;
      iframe.style.display = "none";
      body.moveBefore(iframe, null);
      channel.port.postMessage({ type: "dispose" });
      setTimeout(dispose, CLEANUP_TIMEOUT_MS);
    },
  };
}
