// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";
import type { PanelExtensionContext, SettingsTreeAction } from "@digitalis/suite";
import type {
  DraggedMessagePath,
  MessagePathDropStatus,
} from "@digitalis/suite-base/components/PanelExtensionAdapter";
import {
  ExtensionPanelContext,
  PANEL_THEME_CHANGE_EVENT,
} from "@digitalis/suite-base/components/PanelExtensionAdapter/types";
import InterMedium from "@digitalis/suite-base/styles/assets/Inter-Medium.woff2";
import InterRegular from "@digitalis/suite-base/styles/assets/Inter-Regular.woff2";
import InterSemiBold from "@digitalis/suite-base/styles/assets/Inter-SemiBold.woff2";
import PlexMono from "@digitalis/suite-base/styles/assets/PlexMono.woff2";

import { createExtensionFrame, FrameMessage } from "./extensionFrame";
import { toFrameError } from "./frameError";

const log = Logger.getLogger(__filename);

type RenderFn = NonNullable<PanelExtensionContext["onRender"]>;

type FrameFont = { family: string; weight: string; buffer: ArrayBuffer };

let fonts: Promise<FrameFont[]> | undefined;

/** The app's fonts, which its page can load and a frame with an opaque origin can't. */
async function loadFonts(): Promise<FrameFont[]> {
  return await (fonts ??= Promise.all(
    [
      { family: "Inter", weight: "400", url: InterRegular },
      { family: "Inter", weight: "500", url: InterMedium },
      { family: "Inter", weight: "600", url: InterSemiBold },
      { family: "IBM Plex Mono", weight: "400", url: PlexMono },
    ].map(async ({ url, ...font }) => ({
      ...font,
      buffer: await (await fetch(url)).arrayBuffer(),
    })),
  ));
}

function readTheme(element: HTMLElement) {
  const { color, fontFamily, fontSize, colorScheme } = getComputedStyle(element);
  return { color, fontFamily, fontSize, colorScheme };
}

/** Whether the person is using the page: a frame must not press keys in the app on its own. */
function isUserActive(): boolean {
  // Older browsers can't tell
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  return navigator.userActivation?.isActive ?? true;
}

/**
 * Runs an extension's panel in a frame of its own inside the panel's element.
 * @returns the function that removes it
 */
export function initSandboxedPanel(
  extensionId: string,
  source: string,
  name: string,
  context: ExtensionPanelContext,
): () => void {
  const { panelElement } = context;
  /** Renders the frame works on, oldest first, with the app's callback until it was called */
  const renders = new Map<number, (() => void) | undefined>();
  /** The render state's fields as the frame has them */
  let sent: Record<string, unknown> = {};
  let sentSchemas: unknown;
  let seq = 0;
  /** Where the panel continues when the browser restarts its frame */
  let state = context.initialState;
  const rangeCancels = new Map<number, () => void>();
  const rangePulls = new Map<number, () => void>();
  const dropStatuses = new Map<string, MessagePathDropStatus>();
  // Schemas are many, and few panels read them
  const readsSchemas = /getSchema|getTopicSchema/.test(source);

  /**
   * The app prepares the next frame while the panel draws this one: tell it that a render is done
   * once the panel has nothing older left to draw. A slow panel still holds the app back, one frame
   * later.
   */
  const releaseOldestRender = () => {
    const [oldest] = renders;
    if (oldest) {
      const [id, done] = oldest;
      renders.set(id, undefined);
      done?.();
    }
  };
  const finishRenders = () => {
    const callbacks = [...renders.values()];
    renders.clear();
    for (const done of callbacks) {
      done?.();
    }
  };
  const cancelRanges = () => {
    for (const cancel of rangeCancels.values()) {
      cancel();
    }
    for (const pull of rangePulls.values()) {
      pull();
    }
    rangeCancels.clear();
    rangePulls.clear();
  };
  const showError = (error: Error) => {
    log.error(`Extension panel ${name}`, error);
    finishRenders();
    // The adapter shows what a render throws in the panel, as for a panel in the app's page
    context.onRender = () => {
      throw error;
    };
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- only for `allFrames`
    context.watch("colorScheme");
  };

  const frame = createExtensionFrame({
    parent: panelElement,
    extensionId,
    source,
    onActivated: (_registrations, error) => {
      if (error) {
        log.error(`Extension panel ${name}`, error);
      }
      // What an earlier run of the frame asked for
      if (seq > 0) {
        context.onRender = undefined;
        finishRenders();
        cancelRanges();
        context.unsubscribeAll();
      }
      sent = {};
      sentSchemas = undefined;
      loadFonts().then(
        (loaded) => {
          frame.post({ type: "fonts", fonts: loaded });
        },
        (err: unknown) => {
          log.warn("Fonts for extension panels failed to load", err);
        },
      );
      postSchemas();
      frame.post({
        type: "initPanel",
        name,
        theme: readTheme(panelElement),
        init: {
          initialState: state,
          metadata: context.metadata,
          dataSourceProfile: context.dataSourceProfile,
        },
        has: {
          seekPlayback: context.seekPlayback != undefined,
          advertise: context.advertise != undefined,
          callService: context.callService != undefined,
        },
      });
    },
    onFailed: showError,
    onMessage: (message) => {
      onMessage(message);
    },
  });

  function onMessage(message: FrameMessage) {
    if (message.type === "done") {
      renders.get(message.seq)?.();
      renders.delete(message.seq);
      releaseOldestRender();
    } else if (message.type === "error") {
      const error = toFrameError(message.error);
      if (message.isFatal) {
        showError(error);
      } else {
        log.error(`Extension panel ${name}`, error);
      }
    } else if (message.type === "call") {
      onCall(message.method, message.args, message.id);
    }
  }

  function postSchemas() {
    const current = readsSchemas ? context.unstable_getSchemas?.() : undefined;
    if (current && current.schemas !== sentSchemas) {
      sentSchemas = current.schemas;
      frame.post({
        type: "schemas",
        topicSchemas: new Map(current.topics.map((topic) => [topic.name, topic.schemaName])),
        schemas: current.schemas,
      });
    }
  }

  const render: RenderFn = (renderState, done) => {
    const changes: Record<string, unknown> = {};
    // The state object is reused and each field replaced when it changes, so references tell what
    // the frame doesn't have yet. Without this every frame would copy all of allFrames.
    for (const [key, value] of Object.entries(renderState)) {
      if (sent[key] !== value) {
        sent[key] = value;
        changes[key] = value;
      }
    }
    if ("currentTime" in changes || "topics" in changes || "currentFrame" in changes) {
      postSchemas();
    }
    seq++;
    renders.set(seq, done);
    frame.post({ type: "render", seq, changes });
    releaseOldestRender();
  };

  const requests: Record<string, (...args: never[]) => Promise<unknown>> = {
    callService: async (...args: Parameters<NonNullable<typeof context.callService>>) =>
      await context.callService?.(...args),
    getMessageAtTime: async (...args: Parameters<NonNullable<typeof context.getMessageAtTime>>) =>
      await context.getMessageAtTime?.(...args),
    unstable_fetchAsset: async (uri: string, options?: { referenceUrl?: string }) => {
      if (new URL(uri, window.location.href).origin === window.location.origin) {
        // The app's own files and what its login protects are not the extension's to read
        throw new Error(`Extensions can't fetch from the app: ${uri}`);
      }
      return await context.unstable_fetchAsset(uri, { referenceUrl: options?.referenceUrl });
    },
  };

  const calls: Record<string, (...args: never[]) => void> = {
    onRender: (registration: "set" | "cleared") => {
      context.onRender = registration === "set" ? render : undefined;
    },
    saveState: (newState: Parameters<typeof context.saveState>[0]) => {
      state = newState;
      context.saveState(newState);
    },
    addPanel: ({
      state: panelState,
      type,
      updateIfExists,
    }: {
      state: unknown;
      type: string;
      updateIfExists: boolean;
    }) => {
      context.layout.addPanel({
        type,
        updateIfExists,
        position: "sibling",
        getState: () => panelState,
      });
    },
    updatePanelSettingsEditor: (
      tree: Omit<
        Parameters<PanelExtensionContext["updatePanelSettingsEditor"]>[0],
        "actionHandler"
      >,
    ) => {
      context.updatePanelSettingsEditor({
        ...tree,
        actionHandler: (action: SettingsTreeAction) => {
          frame.post({ type: "settingsAction", action });
        },
      });
    },
    subscribeMessageRange: (id: number, args: { topic: string; convertTo?: string }) => {
      const cancel = context.unstable_subscribeMessageRange({
        ...args,
        onNewRangeIterator: async (batches, ...info) => {
          frame.post({ type: "rangeStart", id, info });
          for await (const batch of batches) {
            if (!rangeCancels.has(id)) {
              return;
            }
            frame.post({ type: "rangeBatch", id, batch });
            // One batch at a time: the frame asks for the next when it has used this one
            await new Promise<void>((resolve) => {
              rangePulls.set(id, resolve);
            });
          }
          frame.post({ type: "rangeEnd", id });
        },
      });
      rangeCancels.set(id, cancel);
    },
    pullMessageRange: (id: number) => {
      rangePulls.get(id)?.();
    },
    cancelMessageRange: (id: number) => {
      rangeCancels.get(id)?.();
      rangeCancels.delete(id);
      rangePulls.get(id)?.();
      rangePulls.delete(id);
    },
    setMessagePathDropConfig: (registration: "set" | "cleared") => {
      dropStatuses.clear();
      context.unstable_setMessagePathDropConfig(
        registration === "set"
          ? {
              getDropStatus: (paths: readonly DraggedMessagePath[]) => {
                // Asked while dragging, again and again: the frame's answer is there the next time
                const key = paths.map((item) => item.path).join("\n");
                const status = dropStatuses.get(key);
                if (!status) {
                  frame.post({ type: "dropStatus", key, paths });
                }
                return status ?? { canDrop: true };
              },
              handleDrop: (paths) => {
                dropStatuses.clear();
                frame.post({ type: "drop", paths });
              },
            }
          : undefined,
      );
    },
    dropStatus: (key: string, status: MessagePathDropStatus) => {
      dropStatuses.set(key, status);
    },
    key: (type: "keydown" | "keyup", init: KeyboardEventInit) => {
      if (isUserActive() && frame.iframe.ownerDocument.activeElement === frame.iframe) {
        frame.iframe.dispatchEvent(
          new KeyboardEvent(type, { ...init, bubbles: true, cancelable: true }),
        );
      }
    },
    focus: () => {
      if (isUserActive()) {
        frame.iframe.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      }
    },
    // What is dragged is for the app: let it pass through the frame until the drag ends
    dragOver: () => {
      const { style, ownerDocument } = frame.iframe;
      if (style.pointerEvents === "none") {
        return;
      }
      style.pointerEvents = "none";
      const drag = new AbortController();
      const end = (event: Event) => {
        // A dragleave within the page has a target it goes to; without one the drag left the window
        if (event.type !== "dragleave" || (event as DragEvent).relatedTarget == undefined) {
          style.pointerEvents = "";
          drag.abort();
        }
      };
      for (const type of ["drop", "dragend", "dragleave", "pointermove"]) {
        ownerDocument.addEventListener(type, end, { signal: drag.signal, capture: true });
      }
    },
  };
  for (const method of [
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
    "unstable_setAlert",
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
        frame.post({ type: "reply", id, value });
      },
      (error: unknown) => {
        frame.post({ type: "reply", id, error: String(error) });
      },
    );
  }

  // The adapter removes the element with the panel, and this listener with it
  panelElement.addEventListener(PANEL_THEME_CHANGE_EVENT, () => {
    frame.post({ type: "theme", theme: readTheme(panelElement) });
  });

  return () => {
    cancelRanges();
    finishRenders();
    frame.dispose();
  };
}
