// SPDX-License-Identifier: MPL-2.0

/**
 * PROTOTYPE. Runs an extension in frames with an opaque origin instead of in the app's page. One
 * short-lived frame activates the extension to learn what it registers; every open panel gets a
 * frame of its own. The frame side is frameRuntime.js.
 *
 * Message converters, topic aliases and camera models are called synchronously by the app, which a
 * frame can't answer, so they are dropped here with a warning.
 */

import Logger from "@digitalis/log";
import type { ExtensionPanelRegistration, PanelExtensionContext } from "@digitalis/suite";
import type { ContributionPoints } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import type { ExtensionInfo, InstalledDataLoader } from "@digitalis/suite-base/types/Extensions";

import FRAME_RUNTIME from "./frameRuntime.js?raw";

const log = Logger.getLogger(__filename);

/** `?extensionSandbox=1` turns the prototype on; `=offline` also takes the network away. */
const FLAG =
  typeof window === "undefined"
    ? undefined
    : new URLSearchParams(window.location.search).get("extensionSandbox");

export function isExtensionSandboxEnabled(): boolean {
  return FLAG != undefined && FLAG !== "0";
}

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob: data:",
  "style-src 'unsafe-inline'",
  "worker-src blob: data:",
  ...(FLAG === "offline"
    ? ["img-src data: blob:", "media-src data: blob:", "font-src data:", "connect-src data: blob:"]
    : [
        "img-src * data: blob:",
        "media-src * data: blob:",
        "font-src * data:",
        "connect-src * data: blob:",
      ]),
].join("; ");

const PAGE = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style id="app-css"></style>
<style>html,body,#panel{height:100%;width:100%;margin:0;overflow:hidden}*{box-sizing:border-box}</style>
<body><div id="panel"></div>
<!-- Never loaded: webpack's "automatic" public path looks for a script with an http address -->
<script type="text/plain" src="https://extension.invalid/extension.js"></script>
<script>${FRAME_RUNTIME.replaceAll("</script", "<\\/script")}</script>`;

type Registrations = {
  panels: string[];
  converters: { fromSchemaName: string; toSchemaName: string }[];
  aliases: number;
  topicConverters: number;
  cameraModels: string[];
  loaders: InstalledDataLoader["args"][];
};

type FrameMessage =
  | { type: "ready" }
  | { type: "activated"; registrations: Registrations }
  | { type: "error"; message: string }
  | { type: "done"; seq: number }
  | { type: "call"; method: string; args: unknown[]; id?: number };

const MODE = process.env.NODE_ENV === "production" ? "production" : "development";

function createFrame(
  parent: HTMLElement,
  onMessage: (message: FrameMessage) => void,
): { iframe: HTMLIFrameElement; port: MessagePort } {
  const iframe = document.createElement("iframe");
  iframe.sandbox.add(
    "allow-scripts",
    "allow-downloads",
    "allow-popups",
    "allow-modals",
    "allow-forms",
  );
  iframe.allow = "gamepad; camera; microphone; geolocation; clipboard-write; fullscreen";
  Object.assign(iframe.style, {
    border: "0",
    display: "block",
    height: "100%",
    width: "100%",
    // Otherwise "normal", and a frame whose scheme differs from its element is painted opaque
    colorScheme: "inherit",
  });
  iframe.srcdoc = PAGE;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }: MessageEvent<FrameMessage>) => {
    onMessage(data);
  };
  iframe.addEventListener(
    "load",
    () => {
      // "*": an opaque origin can't be named. The frame has only run our own page so far.
      iframe.contentWindow?.postMessage(undefined, "*", [port2]);
    },
    { once: true },
  );
  parent.appendChild(iframe);
  return { iframe, port: port1 };
}

/**
 * A view of part of a larger buffer is cloned with the whole buffer, so copy a small part out before
 * posting. A view of nearly all of its buffer, such as an image in its message, is left alone.
 */
export function compactViews(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) {
    return value.byteLength < value.buffer.byteLength * 0.75 && !(value instanceof DataView)
      ? (value as Uint8Array).slice()
      : value;
  }
  if (Array.isArray(value)) {
    const first: unknown = value[0];
    return typeof first === "object" && first != undefined ? value.map(compactViews) : value;
  }
  if (typeof value === "object" && value != undefined && !(value instanceof Map)) {
    let copy: Record<string, unknown> | undefined;
    for (const key in value) {
      const before = (value as Record<string, unknown>)[key];
      if (typeof before === "object" && before != undefined) {
        const after = compactViews(before);
        if (after !== before) {
          copy ??= { ...value };
          copy[key] = after;
        }
      }
    }
    return copy ?? value;
  }
  return value;
}

const storageKey = (extensionId: string) => `extension-storage.${extensionId}`;

function readStorage(extensionId: string): unknown {
  return JSON.parse(localStorage.getItem(storageKey(extensionId)) ?? "[]");
}

function readTheme(element: HTMLElement) {
  const { color, fontFamily, fontSize, colorScheme } = getComputedStyle(element);
  return { color, fontFamily, fontSize, colorScheme };
}

function initSandboxedPanel(
  extensionId: string,
  source: string,
  name: string,
  context: PanelExtensionContext,
): () => void {
  const pendingDone = new Map<number, () => void>();
  const sent: Record<string, unknown> = {};
  const rangeCancels = new Map<number, () => void>();
  const rangePulls = new Map<number, () => void>();
  let seq = 0;

  const { iframe, port } = createFrame(context.panelElement, (message) => {
    switch (message.type) {
      case "ready":
        port.postMessage({
          type: "activate",
          source,
          mode: MODE,
          storage: readStorage(extensionId),
        });
        break;
      case "activated":
        port.postMessage({
          type: "initPanel",
          name,
          theme: readTheme(context.panelElement),
          init: {
            initialState: context.initialState,
            metadata: context.metadata,
            dataSourceProfile: context.dataSourceProfile,
          },
          has: {
            seekPlayback: context.seekPlayback != undefined,
            advertise: context.advertise != undefined,
            callService: context.callService != undefined,
          },
        });
        break;
      case "error":
        log.error(`Extension panel ${name}: ${message.message}`);
        break;
      case "done":
        pendingDone.get(message.seq)?.();
        pendingDone.delete(message.seq);
        break;
      case "call":
        onCall(message.method, message.args, message.id);
        break;
    }
  });

  const render: NonNullable<PanelExtensionContext["onRender"]> = (state, done) => {
    const changes: Record<string, unknown> = {};
    // The state object is reused and each field replaced when it changes, so references tell what
    // the frame doesn't have yet. Without this every frame would copy all of allFrames.
    for (const [key, value] of Object.entries(state)) {
      if (sent[key] !== value) {
        sent[key] = value;
        changes[key] = key === "currentFrame" || key === "allFrames" ? compactViews(value) : value;
      }
    }
    if ("colorScheme" in changes) {
      port.postMessage({ type: "theme", theme: readTheme(context.panelElement) });
    }
    seq++;
    pendingDone.set(seq, done);
    port.postMessage({ type: "render", seq, changes });
  };

  const requests: Record<string, (...args: never[]) => Promise<unknown>> = {
    callService: async (...args: Parameters<NonNullable<typeof context.callService>>) =>
      await context.callService?.(...args),
    getMessageAtTime: async (...args: Parameters<NonNullable<typeof context.getMessageAtTime>>) =>
      await context.getMessageAtTime?.(...args),
    unstable_fetchAsset: async (...args: never[]) =>
      await (
        context as unknown as { unstable_fetchAsset: (...a: never[]) => Promise<unknown> }
      ).unstable_fetchAsset(...args),
  };

  const calls: Record<string, (...args: never[]) => void> = {
    onRender: (state: "set" | "cleared") => {
      context.onRender = state === "set" ? render : undefined;
    },
    addPanel: ({ state, ...args }: { state: unknown; type: string; updateIfExists: boolean }) => {
      context.layout.addPanel({ ...args, position: "sibling", getState: () => state });
    },
    updatePanelSettingsEditor: (
      tree: Omit<Parameters<typeof context.updatePanelSettingsEditor>[0], "actionHandler">,
    ) => {
      context.updatePanelSettingsEditor({
        ...tree,
        actionHandler: (action) => {
          port.postMessage({ type: "settingsAction", action });
        },
      });
    },
    subscribeMessageRange: (id: number, args: { topic: string; convertTo?: string }) => {
      const cancel = context.unstable_subscribeMessageRange({
        ...args,
        onNewRangeIterator: async (batches) => {
          port.postMessage({ type: "rangeStart", id });
          for await (const batch of batches) {
            port.postMessage({ type: "rangeBatch", id, batch: compactViews(batch) });
            // One batch at a time: the frame asks for the next when it has used this one
            await new Promise<void>((resolve) => {
              rangePulls.set(id, resolve);
            });
          }
          port.postMessage({ type: "rangeEnd", id });
        },
      });
      rangeCancels.set(id, cancel);
    },
    pullMessageRange: (id: number) => {
      rangePulls.get(id)?.();
    },
    cancelMessageRange: (id: number) => {
      rangeCancels.get(id)?.();
      rangePulls.get(id)?.();
      rangeCancels.delete(id);
    },
    storage: (entries: [string, string][]) => {
      localStorage.setItem(storageKey(extensionId), JSON.stringify(entries) ?? "[]");
    },
    key: (type: "keydown" | "keyup", init: KeyboardEventInit) => {
      iframe.dispatchEvent(new KeyboardEvent(type, { ...init, bubbles: true, cancelable: true }));
    },
    focus: () => {
      iframe.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    },
  };
  for (const method of [
    "saveState",
    "setParameter",
    "setVariable",
    "setPreviewTime",
    "setSharedPanelState",
    "watch",
    "subscribe",
    "unsubscribeAll",
    "subscribeAppSettings",
    "setDefaultPanelTitle",
    "seekPlayback",
    "advertise",
    "unadvertise",
    "publish",
  ] as const) {
    calls[method] = (...args: never[]) => {
      const fn: ((...a: never[]) => void) | undefined = context[method];
      fn?.(...args);
    };
  }

  /** Only the methods listed above can be reached, whatever name the frame sends. */
  function onCall(method: string, args: unknown[], id: number | undefined) {
    if (id == undefined) {
      if (Object.hasOwn(calls, method)) {
        calls[method]!(...(args as never[]));
      }
      return;
    }
    if (!Object.hasOwn(requests, method)) {
      return;
    }
    requests[method]!(...(args as never[])).then(
      (value) => {
        port.postMessage({ type: "reply", id, value: compactViews(value) });
      },
      (error: unknown) => {
        port.postMessage({ type: "reply", id, error: String(error) });
      },
    );
  }

  return () => {
    for (const cancel of rangeCancels.values()) {
      cancel();
    }
    for (const done of pendingDone.values()) {
      done();
    }
    port.close();
    iframe.remove();
  };
}

export async function buildSandboxedContributionPoints(
  extension: ExtensionInfo,
  source: string,
): Promise<ContributionPoints> {
  const extensionId = extension.id;
  const registrations = await new Promise<Registrations>((resolve, reject) => {
    const container = document.createElement("div");
    container.style.display = "none";
    document.body.appendChild(container);
    const { port } = createFrame(container, (message) => {
      if (message.type === "ready") {
        port.postMessage({
          type: "activate",
          source,
          mode: MODE,
          storage: readStorage(extensionId),
        });
      } else if (message.type === "activated" || message.type === "error") {
        port.close();
        container.remove();
        if (message.type === "activated") {
          resolve(message.registrations);
        } else {
          reject(new Error(message.message));
        }
      }
    });
  });

  const { converters, aliases, topicConverters, cameraModels, loaders } = registrations;
  if (converters.length + aliases + topicConverters + cameraModels.length > 0) {
    log.warn(
      `${extension.qualifiedName}: converters, aliases and camera models don't run in a sandbox yet`,
    );
  }
  return {
    panels: Object.fromEntries(
      registrations.panels.map((name) => {
        const registration: ExtensionPanelRegistration = {
          name,
          initPanel: (context) => initSandboxedPanel(extension.id, source, name, context),
        };
        return [
          `${extension.qualifiedName}.${name}`,
          {
            extensionId: extension.id,
            extensionName: extension.qualifiedName,
            extensionNamespace: extension.namespace,
            registration,
          },
        ];
      }),
    ),
    messageConverters: [],
    topicAliasFunctions: [],
    topicConverters: [],
    panelSettings: {},
    cameraModels: new Map(),
    // The loader itself is WASM, which already runs in a worker with only the imports we give it
    dataLoaders: loaders.map((args) => ({
      extensionId: extension.id,
      extensionName: extension.displayName || extension.qualifiedName,
      extensionNamespace: extension.namespace,
      args,
    })),
  };
}
