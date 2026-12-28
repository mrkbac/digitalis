// SPDX-License-Identifier: MPL-2.0

import { produce } from "immer";
import * as _ from "lodash-es";

import Logger from "@digitalis/log";
import type {
  PanelExtensionContext,
  SettingsTree,
  SettingsTreeAction,
  SettingsTreeField,
  SettingsTreeNode,
} from "@digitalis/suite";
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
import { FrameError, toFrameError } from "./frameError";
import { markUnanswered } from "./unansweredSettings";

const log = Logger.getLogger(__filename);

type RenderFn = NonNullable<PanelExtensionContext["onRender"]>;

/** One reading of a message range by the panel */
type RangeRun = {
  rangeId: number;
  /** Let the next batch go out, or the loop see that the panel stopped reading */
  wake: () => void;
  isStopped: boolean;
  /** The panel's callback returned, or failed with an error */
  finish: (error?: Error) => void;
};

type SettingsNodes = SettingsTree["nodes"];

/** How long a setting shows what the person entered while the panel hasn't answered with it */
const SETTINGS_ANSWER_TIMEOUT_MS = 1000;

function findField(nodes: SettingsNodes, path: readonly string[]): SettingsTreeField | undefined {
  let node: SettingsTreeNode | undefined = { children: nodes };
  for (const key of path.slice(0, -1)) {
    node = node?.children?.[key];
  }
  return node?.fields?.[path.at(-1)!];
}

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

/** Whether the person is using the frame's window: it must not press keys in the app on its own. */
function isUserActive(frame: HTMLIFrameElement): boolean {
  const { navigator } = frame.ownerDocument.defaultView ?? window;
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
  let sentTopics: unknown;
  let seq = 0;
  let hasStarted = false;
  /** Where the panel continues when the browser restarts its frame */
  let state = context.initialState;
  const rangeCancels = new Map<number, () => void>();
  const rangeRuns = new Map<number, RangeRun>();
  let nextRun = 1;
  /** Requests the frame waits for */
  const openRequests = new Map<number, AbortController>();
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
  const stopRun = (run: RangeRun | undefined, error?: Error) => {
    if (run) {
      run.isStopped = true;
      run.wake();
      run.finish(error);
    }
  };
  /** The settings as the panel last sent them */
  let settings: Omit<SettingsTree, "actionHandler"> | undefined;
  /** Values entered in the settings that the panel hasn't answered with yet, oldest first */
  const entered = new Map<
    string,
    { path: readonly string[]; values: unknown[]; timer: ReturnType<typeof setTimeout> }
  >();
  /**
   * The panel's answer comes from another process, so while someone types it is one or more letters
   * behind. Showing it as it is would take those letters out of the field again.
   */
  const showSettings = () => {
    if (!settings) {
      return;
    }
    let { nodes } = settings;
    if (entered.size > 0) {
      nodes = produce(nodes, (draft: SettingsNodes) => {
        for (const { path, values } of entered.values()) {
          const field = findField(draft, path);
          if (field) {
            (field as { value: unknown }).value = values.at(-1);
          }
        }
      });
      // The panel's own nodes stay unmarked, also when it already shows the entered value
      if (nodes === settings.nodes) {
        nodes = { ...nodes };
      }
      markUnanswered(nodes);
    }
    context.updatePanelSettingsEditor({
      ...settings,
      nodes,
      actionHandler: (action: SettingsTreeAction) => {
        frame.post({ type: "settingsAction", action });
        // Only a field has text to keep: a row's visibility changes when the panel answers
        if (action.action === "update" && findField(settings!.nodes, action.payload.path)) {
          const { path, value } = action.payload;
          const key = JSON.stringify(path)!;
          const earlier = entered.get(key);
          clearTimeout(earlier?.timer);
          entered.set(key, {
            path,
            values: [...(earlier?.values ?? []), value],
            // A panel may also refuse the value or change it
            timer: setTimeout(() => {
              entered.delete(key);
              showSettings();
            }, SETTINGS_ANSWER_TIMEOUT_MS),
          });
          showSettings();
        }
      },
    });
  };
  const forgetEntered = () => {
    for (const { timer } of entered.values()) {
      clearTimeout(timer);
    }
    entered.clear();
  };
  /** End everything the frame started, because it is gone. */
  const cancelOpenWork = () => {
    for (const cancel of rangeCancels.values()) {
      cancel();
    }
    for (const run of rangeRuns.values()) {
      stopRun(run);
    }
    rangeCancels.clear();
    rangeRuns.clear();
    for (const request of openRequests.values()) {
      request.abort();
    }
    openRequests.clear();
    forgetEntered();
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
      if (hasStarted) {
        context.onRender = undefined;
        finishRenders();
        const hasEntered = entered.size > 0;
        cancelOpenWork();
        if (hasEntered) {
          // The frame that would have answered is gone
          showSettings();
        }
        context.unsubscribeAll();
      }
      hasStarted = true;
      sent = {};
      sentSchemas = undefined;
      sentTopics = undefined;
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
    if (current && current.topics !== sentTopics) {
      sentTopics = current.topics;
      frame.post({
        type: "topicSchemas",
        topicSchemas: new Map(current.topics.map((topic) => [topic.name, topic.schemaName])),
      });
    }
    if (current && current.schemas !== sentSchemas) {
      sentSchemas = current.schemas;
      frame.post({ type: "schemas", schemas: current.schemas });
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

  const requests: Record<string, (signal: AbortSignal, ...args: never[]) => Promise<unknown>> = {
    callService: async (_signal, ...args: Parameters<NonNullable<typeof context.callService>>) =>
      await context.callService?.(...args),
    getMessageAtTime: async (
      _signal,
      ...args: Parameters<NonNullable<typeof context.getMessageAtTime>>
    ) => await context.getMessageAtTime?.(...args),
    unstable_fetchAsset: async (signal, uri: string, options?: { referenceUrl?: string }) =>
      await context.unstable_fetchAsset(uri, {
        signal,
        referenceUrl: options?.referenceUrl,
        denyAppOrigin: true,
      }),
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
    updatePanelSettingsEditor: (tree: Omit<SettingsTree, "actionHandler">) => {
      settings = tree;
      for (const [key, { path, values, timer }] of entered) {
        const answer = findField(tree.nodes, path)?.value;
        const index = values.findIndex((value) => _.isEqual(value, answer));
        values.splice(0, index + 1);
        if (values.length === 0) {
          clearTimeout(timer);
          entered.delete(key);
        }
      }
      showSettings();
    },
    subscribeMessageRange: (id: number, args: { topic: string; convertTo?: string }) => {
      const cancel = context.unstable_subscribeMessageRange({
        ...args,
        onNewRangeIterator: async (batches, ...info) => {
          const finished = Promise.withResolvers<Error | undefined>();
          const run: RangeRun = {
            rangeId: id,
            wake: () => {},
            isStopped: false,
            finish: finished.resolve,
          };
          const runId = nextRun++;
          rangeRuns.set(runId, run);
          frame.post({ type: "rangeStart", id, runId, info });
          let readError: Error | undefined;
          try {
            for await (const batch of batches) {
              const used = new Promise<void>((resolve) => {
                run.wake = resolve;
              });
              if (!run.isStopped) {
                frame.post({ type: "rangeBatch", runId, batch });
                // One batch at a time: the frame asks for the next when it has used this one
                await used;
              }
              if (run.isStopped) {
                // Closes the iterator
                break;
              }
            }
          } catch (err: unknown) {
            // For the panel's loop, which may handle it
            readError = err as Error;
          }
          frame.post({ type: "rangeEnd", runId, error: readError?.message });
          const error = await finished.promise;
          rangeRuns.delete(runId);
          if (error) {
            throw error;
          }
        },
      });
      rangeCancels.set(id, cancel);
    },
    pullMessageRange: (runId: number) => {
      rangeRuns.get(runId)?.wake();
    },
    /** The panel left its loop over the batches. */
    stopMessageRange: (runId: number) => {
      const run = rangeRuns.get(runId);
      if (run) {
        run.isStopped = true;
        run.wake();
      }
    },
    /** The panel's callback returned, or failed. */
    finishMessageRange: (runId: number, error?: FrameError) => {
      const run = rangeRuns.get(runId);
      if (error) {
        stopRun(run, toFrameError(error));
      } else {
        // Whoever reads the batches may go on after the callback returned
        run?.finish();
      }
    },
    cancelMessageRange: (id: number) => {
      rangeCancels.get(id)?.();
      rangeCancels.delete(id);
      for (const run of rangeRuns.values()) {
        if (run.rangeId === id) {
          stopRun(run);
        }
      }
    },
    abortRequest: (id: number) => {
      openRequests.get(id)?.abort();
      openRequests.delete(id);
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
      if (isUserActive(frame.iframe) && frame.iframe.ownerDocument.activeElement === frame.iframe) {
        frame.iframe.dispatchEvent(
          new KeyboardEvent(type, { ...init, bubbles: true, cancelable: true }),
        );
      }
    },
    focus: () => {
      if (isUserActive(frame.iframe)) {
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
    const request = new AbortController();
    openRequests.set(id, request);
    // A frame that restarted counts its requests from the start again
    const reply = (answer: { value: unknown } | { error: string }) => {
      if (openRequests.get(id) === request) {
        openRequests.delete(id);
        frame.post({ type: "reply", id, ...answer });
      }
    };
    requests[method]!(request.signal, ...(args as never[])).then(
      (value) => {
        reply({ value });
      },
      (error: unknown) => {
        reply({ error: String(error) });
      },
    );
  }

  // The adapter removes the element with the panel, and this listener with it
  panelElement.addEventListener(PANEL_THEME_CHANGE_EVENT, () => {
    frame.post({ type: "theme", theme: readTheme(panelElement) });
  });

  return () => {
    cancelOpenWork();
    finishRenders();
    frame.cleanUpAndDispose();
  };
}
