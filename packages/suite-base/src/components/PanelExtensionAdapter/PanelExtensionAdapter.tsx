// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { compare, fromSec, isGreaterThan, isLessThan, toSec } from "@foxglove/rostime";
import { current, isDraft, produce } from "immer";
import {
  CSSProperties,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useLatest, useMountedState } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import {
  AppSettingValue,
  ExtensionPanelRegistration,
  Immutable,
  MessageEvent,
  PanelExtensionContext,
  ParameterValue,
  SettingsTreeAction,
  Subscription,
  Time,
  VariableValue,
} from "@digitalis/suite";
import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { getTopicToSchemaNameMap } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import {
  collateTopicSchemaConversions,
  ConverterKey,
} from "@digitalis/suite-base/components/PanelExtensionAdapter/messageProcessing";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import {
  EditorSettingsTree,
  EditorSettingsTreeAction,
} from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import { useSetSubscriptions } from "@digitalis/suite-base/components/panelTopics";
import { useAlertsActions } from "@digitalis/suite-base/context/AlertsContext";
import { useAppConfiguration } from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  ExtensionCatalog,
  getExtensionPanelSettings,
  useExtensionCatalog,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { ImmutableSettingsTree } from "@digitalis/suite-base/context/PanelStateContext";
import {
  useClearHoverValue,
  useHoverValue,
  useSetHoverValue,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { usePanelStepTopic } from "@digitalis/suite-base/hooks/usePanelStepTopic";
import { isRecordingSource, PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import {
  AdvertiseOptions,
  InternalSubscribePayload,
  PlayerAlert,
  PlayerPresence,
} from "@digitalis/suite-base/players/types";
import {
  useSetDefaultPanelTitle,
  useUncheckedPanelSettingsTreeUpdate,
} from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { PanelConfig, SaveConfig } from "@digitalis/suite-base/types/panels";
import { assertNever } from "@digitalis/suite-base/util/assertNever";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";
import { useTheme } from "@digitalis/theme";

import { PanelConfigVersionError } from "./PanelConfigVersionError";
import { HiddenFrames } from "./hiddenFrames";
import { mergeChanges } from "./mergeChanges";
import { ExtensionRenderState, RenderStateConfig, initRenderStateBuilder } from "./renderState";
import {
  BuiltinPanelExtensionContext,
  BuiltinSubscription,
  ExtensionPanelContext,
  MessageConverterAlertHandler,
  PANEL_THEME_CHANGE_EVENT,
  TopicSettingsUpdater,
} from "./types";
import { UndeliveredMessages } from "./undeliveredMessages";
import { useSharedPanelState } from "./useSharedPanelState";
import { useSubscribeMessageRange } from "./useSubscribeMessageRange";

/** How long a panel may take to save its initial state, see initialStateUntilRef. */
const INITIAL_STATE_MAX_MS = 5000;

/** Where panels paused the player state they were shown: of several at once, the earliest wins. */
const pausedAt = new WeakMap<object, Time>();

const log = Logger.getLogger(__filename);

/**
 * Find the converter (if any) that would be used for a given convertTo subscription.
 * Extracted to module level to avoid deeply nested function declarations (SonarCloud S2004).
 */
function getConverterForSubscription(
  sub: Subscription,
  topicToSchemaNameMap: Map<string, string | undefined>,
  topicSchemaConverters: Map<ConverterKey, { toSchemaName: string }[]>,
): { toSchemaName: string; supportsLatestPerRenderTick?: boolean } | undefined {
  if (!sub.convertTo) {
    return undefined;
  }

  const topicSchemaName = topicToSchemaNameMap.get(sub.topic);
  if (topicSchemaName && topicSchemaName === sub.convertTo) {
    return undefined;
  }

  const key = `${sub.topic}\n${String(topicSchemaName ?? "<no-schema>")}` as ConverterKey;
  const convertersForTopic = topicSchemaConverters.get(key) ?? [];
  return convertersForTopic.find((conv) => conv.toSchemaName === sub.convertTo);
}

/** The per-topic settings in a panel's config, which a panel that never saved them doesn't have */
function topicsOf(config: { topics?: Record<string, unknown> }): Record<string, unknown> {
  return (config.topics ??= {});
}

type VersionedPanelConfig = Record<string, unknown> & {
  [VERSION_CONFIG_KEY]: number;
};

export const VERSION_CONFIG_KEY = "foxgloveConfigVersion";

function isVersionedPanelConfig(config: unknown): config is VersionedPanelConfig {
  return (
    config != undefined &&
    typeof config === "object" &&
    VERSION_CONFIG_KEY in config &&
    typeof config[VERSION_CONFIG_KEY] === "number"
  );
}

type PanelExtensionAdapterProps = {
  /** function that initializes the panel extension */
  initPanel:
    | ExtensionPanelRegistration["initPanel"]
    | ((context: BuiltinPanelExtensionContext) => void);
  /**
   * If defined, the highest supported version of config the panel supports.
   * Used to prevent older implementations of a panel from trying to access
   * newer, incompatible versions of the panel's config. Panels should include a
   * numbered foxgloveConfigVersion property in their config to control this.
   */
  highestSupportedConfigVersion?: number;
  config: unknown;
  saveConfig: SaveConfig<unknown>;
};

function selectContext(ctx: MessagePipelineContext) {
  return ctx;
}

function selectNothing() {
  return undefined;
}

function selectInstalledMessageConverters(state: ExtensionCatalog) {
  return state.installedMessageConverters;
}

type RenderFn = NonNullable<PanelExtensionContext["onRender"]>;
/**
 * PanelExtensionAdapter renders a panel extension via initPanel
 *
 * The adapter creates a PanelExtensionContext and invokes initPanel using the context.
 */
function PanelExtensionAdapter(
  props: React.PropsWithChildren<PanelExtensionAdapterProps>,
): React.JSX.Element {
  const { initPanel, config, saveConfig, highestSupportedConfigVersion } = props;

  // Unlike the react data flow, the config is only provided to the panel once on setup.
  // The panel is meant to manage the config and call saveConfig on its own.
  //
  // We store the config in a ref to avoid re-initializing the panel when the react config
  // changes.
  const initialState = useLatest(config as RenderStateConfig | undefined);

  // The panel extension context exposes methods on the message pipeline. We don't want
  // the extension context to be re-created when the message pipeline changes since it only
  // needs to act on the latest version of the message pipeline.
  //
  // This getter allows the extension context to remain stable through pipeline changes
  const getMessagePipelineContext = useMessagePipelineGetter();
  // A ref: a change of the syncing setting must not initialize the panel again
  const postBroadcastRef = useLatest(usePostBroadcast());

  // A hidden panel (inactive tab, behind a maximized panel) doesn't re-render for every pipeline
  // update: a pipeline subscription below batches its frames, and it reads the pipeline when it
  // renders a batch.
  const visible = useContext(PanelVisibleContext);
  const messagePipelineContext =
    useMessagePipeline(visible ? selectContext : selectNothing) ?? getMessagePipelineContext();

  const { playerState, pauseFrame, seekPlayback, getMetadata, sortedTopics, sortedServices } =
    messagePipelineContext;
  const setSubscriptions = useSetSubscriptions();

  const { capabilities, profile: dataSourceProfile, presence: playerPresence } = playerState;

  const {
    id: layoutPanelId,
    openSiblingPanel,
    setMessagePathDropConfig,
    type: panelName,
  } = usePanelContext();

  const [panelId] = useState(() => randomUUID());
  const isMounted = useMountedState();
  const [error, setError] = useState<Error | undefined>();
  const [forceConversion, setForceConversion] = useState(new Set<string>());
  const [watchedFields, setWatchedFields] = useState(new Set<keyof ExtensionRenderState>());
  const messageConverters = useExtensionCatalog(selectInstalledMessageConverters);
  const messageConvertersRef = useLatest(messageConverters);

  const [localSubscriptions, setLocalSubscriptions] = useState<Subscription[]>([]);

  const [namedStepTopic, setNamedStepTopic] = useState<{ topic: string | undefined }>();
  const onlyTopic =
    new Set(localSubscriptions.map(({ topic }) => topic)).size === 1
      ? localSubscriptions[0]?.topic
      : undefined;
  usePanelStepTopic(namedStepTopic ? namedStepTopic.topic : onlyTopic);

  const [appSettings, setAppSettings] = useState(new Map<string, AppSettingValue>());
  const [subscribedAppSettings, setSubscribedAppSettings] = useState<string[]>([]);

  const [renderFn, setRenderFn] = useState<RenderFn | undefined>();
  const isPanelInitializedRef = useRef(false);
  /**
   * Until its first render is done, what a panel saves is its initial state, not a user edit. Ends
   * once the user acts on the panel or its settings, and after a while too: some panels never
   * render through `onRender`.
   */
  const initialStateUntilRef = useRef(0);

  const [slowRender, setSlowRender] = useState(false);
  // What `slowRender` and `error` hold. The render effect sets both for every frame, nearly always
  // to the value they have, and React renders this component once more to find that nothing
  // changed. With these the effect sets a state only when it changes.
  const slowRenderRef = useRef(false);
  const hasErrorRef = useRef(false);
  const setDefaultPanelTitle = useSetDefaultPanelTitle();
  const { setAlert, clearSessionAlert: clearAlert } = useAlertsActions();

  // Tracks the ids of alerts this panel has set (via unstable_setAlert) so they can be cleared
  // when the panel unmounts. Alerts are namespaced by panelId to avoid collisions across panels.
  const panelAlertIdsRef = useRef(new Set<string>());

  const { globalVariables, setGlobalVariables } = useGlobalVariables();

  // Per instance, so one panel clearing its preview time never drops another panel's hover
  const hoverComponentId = `PanelExtensionAdapter:${panelId}`;
  const hoverValue = useHoverValue({
    componentId: hoverComponentId,
    isPlaybackSeconds: true,
    // Don't re-render on every timeline hover move unless the panel uses previewTime.
    disableUpdates: !watchedFields.has("previewTime"),
  });
  const setHoverValue = useSetHoverValue();
  const clearHoverValue = useClearHoverValue();

  // track the advertisements requested by the panel context
  // topic -> advertisement
  const advertisementsRef = useRef(new Map<string, AdvertiseOptions>());

  const {
    palette: { mode: colorScheme },
  } = useTheme();

  const appConfiguration = useAppConfiguration();

  // initRenderStateBuilder render produces a function which computes the latest render state from a set of inputs
  // Spiritually its like a reducer
  const [buildRenderState, setBuildRenderState] = useState(() => initRenderStateBuilder());

  const [sharedPanelState, setSharedPanelState] = useSharedPanelState();
  const emitMessageConverterAlert = useMemo<MessageConverterAlertHandler>(
    () => (converter, alert, alertId) => {
      const converterTag = `message-converter:${converter.extensionId ?? "unknown"}:${
        converter.fromSchemaName
      }->${converter.toSchemaName}`;
      const tag = alertId ? `${converterTag}:${alertId}` : converterTag;
      setAlert(tag, alert);
    },
    [setAlert],
  );

  const subscribeMessageRange = useSubscribeMessageRange(emitMessageConverterAlert);

  // Register handlers to update the app settings we subscribe to
  useEffect(() => {
    const handlers = new Map<string, (newValue: AppSettingValue) => void>();

    for (const key of subscribedAppSettings) {
      const handler = (newValue: AppSettingValue) => {
        setAppSettings((old) => {
          old.set(key, newValue);
          return new Map(old);
        });
      };
      handlers.set(key, handler);
      appConfiguration.addChangeListener(key, handler);
    }

    const newAppSettings = new Map<string, AppSettingValue>();
    for (const key of subscribedAppSettings) {
      newAppSettings.set(key, appConfiguration.get(key));
    }

    setAppSettings(newAppSettings);

    return () => {
      for (const [key, handler] of handlers.entries()) {
        appConfiguration.removeChangeListener(key, handler);
      }
    };
  }, [appConfiguration, subscribedAppSettings]);

  const messageEvents = useMemo(
    () => messagePipelineContext.messageEventsBySubscriberId.get(panelId),
    [messagePipelineContext.messageEventsBySubscriberId, panelId],
  );

  // The rendering ref holds the token of the render in progress (calling the panel's render
  // function), so a late done() from an earlier render or panel instance can't end the current one.
  //
  // If another update arrives before the panel finishes rendering, we will update the
  // slowRenderState to indicate that the panel could not keep up with rendering relative to
  // updates.
  const renderingRef = useRef<object | undefined>(undefined);
  /** Releases the frame that the latest render holds, if it still does */
  const abandonRenderRef = useRef<(() => void) | undefined>(undefined);

  // Keep the last message of a newly subscribed topic until a rendered
  // frame has delivered it (see UndeliveredMessages).
  const [undelivered] = useState(() => new UndeliveredMessages());
  // A hidden panel keeps every message but renders them in batches (see HiddenFrames).
  const [hiddenFrames] = useState(() => new HiddenFrames());
  // Pending frames belong to the seek that produced them.
  const lastSeekTimeRef = useRef(playerState.activeData?.lastSeekTime);
  const lastCurrentTimeRef = useRef(playerState.activeData?.currentTime);
  // Watched fields update through React state; keep injected messages until currentFrame is watched.
  const deliverHeld = watchedFields.has("currentFrame");
  // The render-done callback belongs to the render that started it; read the current gate, since
  // the panel may start watching currentFrame while that render is in progress.
  const deliverHeldRef = useLatest(deliverHeld);
  // Re-runs the render effect when the panel finishes a render while messages are still held or
  // hidden frames are queued, so they are delivered even if no new frame follows (e.g. a static
  // scene, or a source that went quiet).
  const [heldRetry, setHeldRetry] = useState(0);
  // An update that arrived while the panel was rendering, rendered once it is done
  const skippedRenderRef = useRef(false);
  const retryIfHeld = useCallback(() => {
    if (
      skippedRenderRef.current ||
      (deliverHeldRef.current && undelivered.hasHeld()) ||
      hiddenFrames.hasPending()
    ) {
      skippedRenderRef.current = false;
      setHeldRetry((n) => n + 1);
    }
  }, [deliverHeldRef, hiddenFrames, undelivered]);
  // A hidden panel's queued frames are delivered when its interval ends, even if no frame follows.
  const hiddenRetryTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(hiddenRetryTimerRef.current);
    },
    [],
  );

  // Records a pipeline frame for this panel; frames from before a seek are dropped
  const notePipelineFrame = useCallback(
    (
      state: MessagePipelineContext["playerState"],
      frame: Immutable<MessageEvent[]> | undefined,
      { visible: isVisible }: { visible: boolean },
    ) => {
      const lastSeekTime = state.activeData?.lastSeekTime;
      const currentTime = state.activeData?.currentTime;
      // Slow seeks acknowledge the target position before lastSeekTime changes.
      const seekAcknowledged =
        state.presence === PlayerPresence.BUFFERING &&
        isRecordingSource(state.capabilities) &&
        currentTime != undefined &&
        lastCurrentTimeRef.current != undefined &&
        compare(currentTime, lastCurrentTimeRef.current) !== 0;
      if (lastSeekTime !== lastSeekTimeRef.current || seekAcknowledged) {
        undelivered.clearPending();
        hiddenFrames.clear();
      }
      lastSeekTimeRef.current = lastSeekTime;
      lastCurrentTimeRef.current = currentTime;
      undelivered.hold(frame);
      // Only a panel that reads currentFrame needs the frames it hasn't rendered yet
      if (deliverHeldRef.current) {
        hiddenFrames.add(frame, { visible: isVisible });
      }
    },
    [deliverHeldRef, hiddenFrames, undelivered],
  );

  // While hidden, collect frames outside React and re-render at most once per batch interval
  const subscribeMessagePipeline = useMessagePipelineSubscribe();
  // A layout effect: the hidden selector stops re-renders at this commit, so a frame emitted
  // before a passive effect ran would be missed.
  useLayoutEffect(() => {
    if (visible) {
      return;
    }
    return subscribeMessagePipeline((ctx) => {
      notePipelineFrame(ctx.playerState, ctx.messageEventsBySubscriberId.get(panelId), {
        visible: false,
      });
      hiddenRetryTimerRef.current ??= setTimeout(() => {
        hiddenRetryTimerRef.current = undefined;
        setHeldRetry((n) => n + 1);
      }, hiddenFrames.waitMs(performance.now()));
    });
  }, [hiddenFrames, notePipelineFrame, panelId, subscribeMessagePipeline, visible]);

  useLayoutEffect(() => {
    notePipelineFrame(playerState, messageEvents, { visible });

    /**
     * We need to check that the panel has been initialized because the renderFn function is being
     * called between the initPanel's useLayoutEffect cleanup and initPanel being called
     * again even if setRenderFn(undefined) is called in the cleanup function. This causes
     * the old renderFn to be called in this effect and pauseFrame to happen, but it is never
     * resumed, thus causing a 5 second delay in all panels in the layout to be loaded.
     */
    if (!renderFn || !isPanelInitializedRef.current) {
      return;
    }

    const now = performance.now();
    if (hiddenFrames.shouldWait({ visible, now })) {
      if (hiddenFrames.hasPending() && hiddenRetryTimerRef.current == undefined) {
        hiddenRetryTimerRef.current = setTimeout(() => {
          hiddenRetryTimerRef.current = undefined;
          setHeldRetry((n) => n + 1);
        }, hiddenFrames.waitMs(now));
      }
      return;
    }
    // Still rendering: retry once it is done (retryIfHeld). Before taking queued frames or held
    // messages, which count as handed out, and before building the state, which commits what it
    // hands out (variables, preview time, seek).
    if (renderingRef.current != undefined) {
      if (!slowRenderRef.current) {
        slowRenderRef.current = true;
        setSlowRender(true);
      }
      skippedRenderRef.current = true;
      return;
    }
    clearTimeout(hiddenRetryTimerRef.current);
    hiddenRetryTimerRef.current = undefined;
    const pipelineFrame = hiddenFrames.take(messageEvents, now);

    const subscribedTopics = new Set(localSubscriptions.map((sub) => sub.topic));
    const currentFrame = deliverHeld
      ? undelivered.frameFor(pipelineFrame, subscribedTopics)
      : pipelineFrame;

    let deferred: Promise<void> | undefined;
    const renderState = buildRenderState({
      appSettings,
      colorScheme,
      currentFrame,
      emitAlert: emitMessageConverterAlert,
      globalVariables,
      hoverValue,
      messageConverters,
      playerState,
      sharedPanelState,
      sortedTopics,
      sortedServices,
      subscriptions: localSubscriptions,
      watchedFields,
      forceConversion,
      config: initialState.current,
      onDeferred: (settled) => {
        deferred = settled;
      },
    });

    if (!renderState) {
      return;
    }

    // Clear any conversions that were forced.
    forceConversion.clear();

    if (slowRenderRef.current) {
      slowRenderRef.current = false;
      setSlowRender(false);
    }
    // Only visible panels hold the next frame: a hidden panel's batch render must not stall playback.
    const resumeFrame = visible ? pauseFrame(panelId) : () => {};

    if (deliverHeld) {
      undelivered.markDelivered(currentFrame, subscribedTopics);
    }

    // tell the panel to render and lockout future renders until rendering is complete
    const renderToken = {};
    renderingRef.current = renderToken;
    // An object: TypeScript doesn't see the done callback set it before the catch reads it
    const render = { done: false, isAbandoned: false };
    abandonRenderRef.current = () => {
      if (!render.done) {
        render.done = true;
        render.isAbandoned = true;
        resumeFrame();
      }
    };
    const renderPanel = () => {
      try {
        if (hasErrorRef.current) {
          hasErrorRef.current = false;
          setError(undefined);
        }
        renderFn(renderState, () => {
          // ignore any additional done calls from the panel
          if (render.done) {
            if (!render.isAbandoned) {
              log.warn(`${panelId} called render done function twice`);
            }
            return;
          }
          render.done = true;
          initialStateUntilRef.current = 0;
          resumeFrame();
          if (renderingRef.current === renderToken) {
            renderingRef.current = undefined;
            retryIfHeld();
          }
        });
      } catch (e: unknown) {
        hasErrorRef.current = true;
        setError(toError(e));
        // A render that threw never calls done: release the frame, or every panel waits for the
        // frame timeout
        if (!render.done) {
          render.done = true;
          resumeFrame();
          if (renderingRef.current === renderToken) {
            renderingRef.current = undefined;
          }
        }
      }
    };
    if (deferred) {
      // Converters outside the app's page still work on some of the messages
      void deferred.then(() => {
        if (isPanelInitializedRef.current && renderingRef.current === renderToken) {
          renderPanel();
        }
      });
    } else {
      renderPanel();
    }
  }, [
    appSettings,
    buildRenderState,
    colorScheme,
    deliverHeld,
    emitMessageConverterAlert,
    globalVariables,
    heldRetry,
    hiddenFrames,
    hoverValue,
    localSubscriptions,
    messageConverters,
    messageEvents,
    panelId,
    pauseFrame,
    playerState,
    renderFn,
    retryIfHeld,
    sharedPanelState,
    sortedTopics,
    sortedServices,
    undelivered,
    visible,
    watchedFields,
    initialState,
    forceConversion,
    notePipelineFrame,
  ]);

  const updatePanelSettingsTree = useUncheckedPanelSettingsTreeUpdate();

  // A ref: converters outside the app's page update their settings nodes, which must not restart the
  // panel
  const extensionsSettingsRef = useLatest(useExtensionCatalog(getExtensionPanelSettings));
  // Handlers outside the app's page answer later; the next one must start from their result
  const remoteSettingsRef = useRef(Promise.resolve());

  type PartialPanelExtensionContext = Omit<ExtensionPanelContext, "panelElement">;

  const messagePipelineState = useMessagePipelineGetter();

  const partialExtensionContext = useMemo<PartialPanelExtensionContext>(() => {
    const layout: PanelExtensionContext["layout"] = {
      addPanel: ({ position, type, updateIfExists, getState }) => {
        if (!isMounted()) {
          return;
        }

        // Check if it is not sibling. Currently it is impossible, but in the future it might be possible.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (position !== "sibling") {
          assertNever(position, `Unsupported position for addPanel: ${position}`);
        }

        openSiblingPanel({
          panelType: type,
          updateIfExists,
          siblingConfigCreator: (existingConfig) => getState(existingConfig) as PanelConfig,
        });
      },
    };

    const extensionSettingsActionHandler = (
      editorAction: EditorSettingsTreeAction,
      updateTopicSettings: TopicSettingsUpdater = (updateSettings) => {
        saveConfig(produce(updateSettings));
      },
    ) => {
      if (editorAction.action === "reorder-node" || editorAction.action === "reorder-children") {
        return; // Message converter settings don't support reordering
      }
      // Converter settings use the Lichtblick API; Foxglove-only inputs reach them unchanged.
      const action = editorAction as SettingsTreeAction;
      const {
        payload: { path },
      } = action;

      const [category, topicName] = path;

      if (category === "topics" && topicName != undefined) {
        const topicToSchemaNameMap = getTopicToSchemaNameMap(messagePipelineState());
        const schemaName = topicToSchemaNameMap[topicName];

        if (schemaName == undefined) {
          return;
        }

        const settings = extensionsSettingsRef.current[panelName]?.[schemaName];
        const { handleRemotely } = settings ?? {};
        if (handleRemotely) {
          remoteSettingsRef.current = remoteSettingsRef.current
            .then(async () => {
              let topicConfig: unknown;
              updateTopicSettings((draft) => {
                const value = topicsOf(draft)[topicName];
                topicConfig = isDraft(value) ? current(value) : value;
              });
              const newConfig = await handleRemotely(action, topicConfig ?? {});
              if (!isMounted()) {
                return;
              }
              updateTopicSettings((draft) => {
                // The panel may have saved other settings of the topic in the meantime
                const topics = topicsOf(draft);
                const value = topics[topicName];
                const latest = (isDraft(value) ? current(value) : value) ?? {};
                topics[topicName] = mergeChanges(topicConfig ?? {}, newConfig, latest);
              });
              setForceConversion(() => new Set([topicName]));
            })
            .catch((err: unknown) => {
              log.error("A message converter's settings handler failed", err);
            });
        } else if (settings) {
          updateTopicSettings((draft) => {
            const topics = topicsOf(draft);
            topics[topicName] ??= {};
            settings.handler(action, topics[topicName]);
          });
          setForceConversion(() => new Set([topicName]));
        }
      }
    };

    const subscribeMessageRangeIfMounted: PanelExtensionContext["unstable_subscribeMessageRange"] =
      (args) => (isMounted() ? subscribeMessageRange(args) : () => {});

    return {
      initialState: initialState.current,

      saveState: (state) => {
        if (!isMounted()) {
          return;
        }
        const isInitialState = performance.now() < initialStateUntilRef.current;
        saveConfig(state, isInitialState ? { fillsDefaults: true } : undefined);
      },

      unstable_saveDefaults: (state) => {
        if (!isMounted()) {
          return;
        }
        saveConfig(state as Partial<unknown>, { fillsDefaults: true });
      },

      layout,

      metadata: getMetadata(),

      seekPlayback: seekPlayback
        ? (stamp: number | Time) => {
            if (!isMounted()) {
              return;
            }
            const seekTarget = typeof stamp === "object" ? stamp : fromSec(stamp);
            seekPlayback(seekTarget);
          }
        : undefined,

      dataSourceProfile,

      setParameter: (name: string, value: ParameterValue) => {
        if (!isMounted()) {
          return;
        }
        getMessagePipelineContext().setParameter(name, value);
      },

      setVariable: (name: string, value: VariableValue) => {
        if (!isMounted()) {
          return;
        }
        setGlobalVariables({ [name]: value });
      },

      setPreviewTime: (stamp: number | undefined) => {
        if (!isMounted()) {
          return;
        }
        if (stamp == undefined) {
          clearHoverValue(hoverComponentId);
        } else {
          const ctx = getMessagePipelineContext();
          const startTime = ctx.playerState.activeData?.startTime;
          // if we don't have a start time we cannot correctly set the playback seconds hover value
          // this hover value needs seconds from start
          if (!startTime) {
            return;
          }
          const secondsFromStart = stamp - toSec(startTime);
          setHoverValue({
            type: "PLAYBACK_SECONDS",
            componentId: hoverComponentId,
            value: secondsFromStart,
          });
        }
      },

      setSharedPanelState,

      // oxlint-disable-next-line typescript/no-deprecated -- implements every overload
      watch: (field: keyof ExtensionRenderState) => {
        if (!isMounted()) {
          return;
        }
        setWatchedFields((old) => {
          if (old.has(field)) {
            // In React 18 we noticed that this setter function would be called in an infinite loop
            // even though watch() was not called repeatedly. Adding this early return of the old
            // value fixed the issue.
            return old;
          }
          const newWatchedFields = new Set(old);
          newWatchedFields.add(field);
          return newWatchedFields;
        });
      },

      // oxlint-disable-next-line typescript/no-deprecated -- implements every overload
      subscribe: (topics: ReadonlyArray<string | BuiltinSubscription>) => {
        if (!isMounted()) {
          return;
        }
        // ExtensionPanel-Facing subscription type
        const localSubs = topics.map((item): BuiltinSubscription => {
          if (typeof item === "string") {
            return { topic: item, preload: true };
          }

          return item;
        });

        // Resolve topic -> schemaName for converter lookup. If we don't know the schema yet,
        // we default to no sampling (safe "needs all" behavior). Read at call time: on a live
        // source, topics and their schemas arrive after the panel first subscribes.
        const currentTopics = getMessagePipelineContext().sortedTopics;
        const topicToSchemaNameMap = new Map(
          currentTopics.map((topic) => [topic.name, topic.schemaName]),
        );

        // Use the same conversion resolution as renderState to identify converters that apply.
        const { topicSchemaConverters } = collateTopicSchemaConversions(
          localSubs,
          currentTopics,
          messageConvertersRef.current,
        );

        const subscribePayloads = localSubs.map((item): InternalSubscribePayload => {
          const preloadType = item.preload === true ? "full" : "partial";
          const pairsWith = item.pairsWith && { pairsWith: item.pairsWith };

          // Preload requires full message history, so sampling is never allowed here.
          // Also, if the panel didn't request sampling, default to "needs all".
          if (item.preload === true || item.sampling?.mode !== "latest-per-render-tick") {
            return { topic: item.topic, preloadType, ...pairsWith };
          }

          // Native/direct paths are sampled when the panel asks for it. Converted paths are only
          // sampled if the converter explicitly declares it supports latest-per-render-tick.
          // If allowed, we set both the sampling request and the internal authorization bit.
          // MessagePipeline merge logic strips sampling requests unless authorization is present.
          const converter = getConverterForSubscription(
            item,
            topicToSchemaNameMap,
            topicSchemaConverters,
          );
          const topicSchemaName = topicToSchemaNameMap.get(item.topic);
          const isNativePath =
            item.convertTo == undefined ||
            (topicSchemaName != undefined && topicSchemaName === item.convertTo);
          const samplingAllowed = isNativePath || converter?.supportsLatestPerRenderTick === true;

          return {
            topic: item.topic,
            preloadType,
            ...pairsWith,
            samplingRequest: samplingAllowed ? item.sampling : undefined,
            samplingAuthorized: samplingAllowed ? true : undefined,
          };
        });

        undelivered.setRequestedTopics(new Set(localSubs.map((sub) => sub.topic)));
        // A topic needs only its latest message per render if every subscription to it may sample
        const unsampledTopics = new Set(
          subscribePayloads
            .filter((payload) => payload.samplingRequest == undefined)
            .map((payload) => payload.topic),
        );
        hiddenFrames.setSampledTopics(
          new Set(localSubs.map((sub) => sub.topic).filter((topic) => !unsampledTopics.has(topic))),
        );
        setLocalSubscriptions(localSubs);
        setSubscriptions(panelId, subscribePayloads);
      },

      advertise: capabilities.includes(PLAYER_CAPABILITIES.advertise)
        ? (topic: string, datatype: string, options) => {
            if (!isMounted()) {
              return;
            }
            const payload: AdvertiseOptions = {
              topic,
              schemaName: datatype,
              options,
            };
            advertisementsRef.current.set(topic, payload);

            getMessagePipelineContext().setPublishers(
              panelId,
              Array.from(advertisementsRef.current.values()),
            );
          }
        : undefined,

      unadvertise: capabilities.includes(PLAYER_CAPABILITIES.advertise)
        ? (topic: string) => {
            if (!isMounted()) {
              return;
            }
            advertisementsRef.current.delete(topic);
            getMessagePipelineContext().setPublishers(
              panelId,
              Array.from(advertisementsRef.current.values()),
            );
          }
        : undefined,

      publish: capabilities.includes(PLAYER_CAPABILITIES.advertise)
        ? (topic, message) => {
            if (!isMounted()) {
              return;
            }
            getMessagePipelineContext().publish({
              topic,
              msg: message as Record<string, unknown>,
            });
          }
        : undefined,

      callService: capabilities.includes(PLAYER_CAPABILITIES.callServices)
        ? async (service, request): Promise<unknown> => {
            if (!isMounted()) {
              throw new Error("Service call after panel was unmounted");
            }
            return await getMessagePipelineContext().callService(service, request);
          }
        : undefined,

      unstable_fetchAsset: async (uri, options) => {
        if (!isMounted()) {
          throw new Error("Asset fetch after panel was unmounted");
        }
        return await getMessagePipelineContext().fetchAsset(uri, options);
      },

      unsubscribeAll: () => {
        if (!isMounted()) {
          return;
        }
        undelivered.setRequestedTopics(new Set());
        hiddenFrames.setSampledTopics(new Set());
        setLocalSubscriptions([]);
        setSubscriptions(panelId, []);
      },

      subscribeAppSettings: (settings: string[]) => {
        if (!isMounted()) {
          return;
        }
        setSubscribedAppSettings(settings);
      },

      updatePanelSettingsEditor: (panelSettings, updateTopicSettings?: TopicSettingsUpdater) => {
        if (!isMounted()) {
          return;
        }
        // Lichtblick and Foxglove trees both go to the editor as-is; it renders either API.
        const settings = panelSettings as Immutable<EditorSettingsTree>;
        const actionHandler = (action: EditorSettingsTreeAction) => {
          initialStateUntilRef.current = 0;
          settings.actionHandler(action);
          extensionSettingsActionHandler(action, updateTopicSettings);
        };
        updatePanelSettingsTree({ ...settings, actionHandler } as ImmutableSettingsTree);
      },

      setDefaultPanelTitle: (title: string) => {
        if (!isMounted()) {
          return;
        }
        setDefaultPanelTitle(title);
      },

      unstable_setAlert: (alertId: string, alert: Immutable<PlayerAlert> | undefined) => {
        if (!isMounted()) {
          return;
        }
        const tag = `panel-alert:${panelId}:${alertId}`;
        if (alert == undefined) {
          panelAlertIdsRef.current.delete(alertId);
          clearAlert(tag);
        } else {
          panelAlertIdsRef.current.add(alertId);
          setAlert(tag, alert);
        }
      },

      /**
       * EXPERIMENTAL: Subscribe to message ranges for efficient batch processing.
       *
       * This API is marked as "unstable" because it's still experimental and not fully functional.
       * We're gradually testing and refining this feature to see how it performs in real-world scenarios.
       *
       * The API may change without notice as we gather feedback and improve the implementation.
       * Use with caution in production environments.
       *
       * Current limitations:
       * - Performance characteristics may vary
       * - Error handling is still being refined
       * - API surface may change based on testing feedback
       */
      unstable_subscribeMessageRange: subscribeMessageRangeIfMounted,
      subscribeMessageRange: subscribeMessageRangeIfMounted,
      // Deprecated Foxglove name that older Foxglove extensions still call.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      UNSTABLE_subscribeMessageRange: subscribeMessageRangeIfMounted,

      async getMessageAtTime(topic: string, time: Time) {
        if (!isMounted()) {
          return undefined;
        }
        return await getMessagePipelineContext().getMessageAtTime(topic, time);
      },

      unstable_pausePlayback: (at) => {
        const ctx = getMessagePipelineContext();
        const { activeData } = ctx.playerState;
        if (!isMounted() || activeData?.isPlaying !== true || !ctx.pausePlayback) {
          return false;
        }
        const { currentTime } = activeData;
        const time = at == undefined || isGreaterThan(at, currentTime) ? currentTime : at;
        const earlier = pausedAt.get(activeData);
        if (earlier && !isLessThan(time, earlier)) {
          return true;
        }
        pausedAt.set(activeData, time);
        ctx.pausePlayback();
        if (at) {
          // Also at the current time: live data received since has the same time or a later one
          ctx.seekPlayback?.(time);
        }
        postBroadcastRef.current({ type: "pause", time });
        return true;
      },

      unstable_keepLiveClip: async ({ at, ...args }) => {
        const ctx = getMessagePipelineContext();
        const time = at ?? ctx.playerState.activeData?.currentTime;
        if (!isMounted() || !time || isRecordingSource(ctx.playerState.capabilities)) {
          return undefined;
        }
        return (
          (await ctx.keepLiveClip?.({ at: time, ...args })) ?? {
            type: "failed",
            error: new Error("This connection keeps no history"),
          }
        );
      },

      unstable_setStepTopic: (topic: string | undefined) => {
        if (isMounted()) {
          setNamedStepTopic({ topic });
        }
      },

      unstable_setMessagePathDropConfig(dropConfig) {
        setMessagePathDropConfig(dropConfig);
      },

      getTopicSchema(topic: string) {
        if (!isMounted()) {
          return;
        }

        const ctx = getMessagePipelineContext();
        const datatypes = ctx.playerState.activeData?.datatypes;
        if (datatypes == undefined) {
          return;
        }
        const schemaMap = getTopicToSchemaNameMap(ctx);
        const schemaName = schemaMap[topic];
        if (schemaName == undefined) {
          return;
        }
        return datatypes.get(schemaName);
      },

      getSchema(schemaName: string) {
        if (!isMounted()) {
          return;
        }
        const ctx = getMessagePipelineContext();
        const datatypes = ctx.playerState.activeData?.datatypes;
        if (datatypes == undefined) {
          return;
        }
        return datatypes.get(schemaName);
      },

      unstable_hasSkippedMessages: () =>
        getMessagePipelineContext().playerState.activeData?.hasSkippedMessages === true,

      unstable_getSchemas() {
        const { playerState: state, sortedTopics: topics } = getMessagePipelineContext();
        const schemas = state.activeData?.datatypes;
        return schemas && { schemas, topics };
      },
    };
    // Disable this rule because the metadata function. If used, it will break.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    initialState,
    seekPlayback,
    dataSourceProfile,
    setSharedPanelState,
    capabilities,
    isMounted,
    openSiblingPanel,
    saveConfig,
    extensionsSettingsRef,
    panelName,
    getMessagePipelineContext,
    setGlobalVariables,
    clearHoverValue,
    hoverComponentId,
    setHoverValue,
    setSubscriptions,
    undelivered,
    hiddenFrames,
    messageConvertersRef,
    panelId,
    updatePanelSettingsTree,
    setDefaultPanelTitle,
    postBroadcastRef,
    setMessagePathDropConfig,
    subscribeMessageRange,
    setAlert,
    clearAlert,
  ]);

  const panelContainerRef = useRef<HTMLDivElement>(null);

  const configTooNew = useMemo(() => {
    const latestConfig = initialState.current;
    return (
      isVersionedPanelConfig(latestConfig) &&
      highestSupportedConfigVersion != undefined &&
      latestConfig[VERSION_CONFIG_KEY] > highestSupportedConfigVersion
    );
  }, [initialState, highestSupportedConfigVersion]);

  const playerIsInitializing = playerPresence === PlayerPresence.INITIALIZING;

  // Manage extension lifecycle by calling initPanel() when the panel context changes.
  //
  // If we useEffect here instead of useLayoutEffect, the prevRenderState can get polluted with data
  // from a previous panel instance.
  useLayoutEffect(() => {
    if (!panelContainerRef.current) {
      throw new Error("Expected panel container to be mounted");
    }

    // Also don't show panel when the player is initializing. The initializing state is temporary for
    // players to go through to load their sources. Once a player has completed initialization `initPanel` is called again (or even a few times),
    // because parts of the player context have changed. This cleans up the old panel that was present
    // during initialization. So there can be no state held between extension panels between initialization and
    // whatever follows it. To prevent this unnecessary render, we do not render the panel during initialization.
    if (configTooNew || playerIsInitializing) {
      return;
    }

    // Reset local state when the panel element is mounted or changes
    setRenderFn(undefined);
    renderingRef.current = undefined;
    undelivered.reset();
    slowRenderRef.current = false;
    setSlowRender(false);

    setBuildRenderState(() => initRenderStateBuilder());

    const panelElement = document.createElement("div");
    panelElement.style.width = "100%";
    panelElement.style.height = "100%";
    panelElement.style.overflow = "hidden";
    // This root has no PanelContext; a comparison copy shares the outer data-panel-id, so name the
    // instance here (usePanelMenuItems reads it).
    panelElement.dataset.panelInstanceId = layoutPanelId;
    panelContainerRef.current.appendChild(panelElement);
    // Sandboxed panels forward pointerdown and keydown from their frame
    for (const type of ["pointerdown", "keydown", "wheel", "drop"]) {
      panelElement.addEventListener(
        type,
        () => {
          initialStateUntilRef.current = 0;
        },
        { capture: true, passive: true },
      );
    }

    // All instances share panelId, and a panel's own cleanup can run after the next instance has
    // initialized (createSyncRoot unmounts in a microtask; extension settings can load after the
    // layout). Ignore calls from an instance that is no longer the current one, so they can't
    // clear the new instance's subscriptions or overwrite its settings tree or config.
    let isCurrentInstance = true;
    const ifCurrent = <F extends (...args: never[]) => void>(fn: F): F =>
      ((...args: Parameters<F>) => {
        if (isCurrentInstance) {
          fn(...args);
        }
      }) as F;
    const ctx = partialExtensionContext;
    const advertisements = advertisementsRef.current;
    // This instance's message ranges, cancelled when it is replaced, not only on unmount
    const rangeCancels = new Set<() => void>();
    const subscribeInstanceRange: PanelExtensionContext["unstable_subscribeMessageRange"] = (
      args,
    ) => {
      if (!isCurrentInstance) {
        return () => {};
      }
      const cancel = ctx.unstable_subscribeMessageRange(args);
      const release = () => {
        rangeCancels.delete(release);
        cancel();
      };
      rangeCancels.add(release);
      return release;
    };

    log.info(`Init panel ${panelId}`);
    const context: ExtensionPanelContext = {
      panelElement,
      ...ctx,
      layout: { addPanel: ifCurrent(ctx.layout.addPanel) },
      saveState: ifCurrent(ctx.saveState),
      unstable_saveDefaults: ctx.unstable_saveDefaults && ifCurrent(ctx.unstable_saveDefaults),
      seekPlayback: ctx.seekPlayback && ifCurrent(ctx.seekPlayback),
      setParameter: ifCurrent(ctx.setParameter),
      setVariable: ifCurrent(ctx.setVariable),
      setPreviewTime: ifCurrent(ctx.setPreviewTime),
      setSharedPanelState: ifCurrent(ctx.setSharedPanelState),
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- wraps every overload
      watch: ifCurrent(ctx.watch),
      // Wraps both overloads, not only the deprecated one.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      subscribe: ifCurrent(ctx.subscribe),
      unsubscribeAll: ifCurrent(ctx.unsubscribeAll),
      advertise: ctx.advertise && ifCurrent(ctx.advertise),
      unadvertise: ctx.unadvertise && ifCurrent(ctx.unadvertise),
      publish: ctx.publish && ifCurrent(ctx.publish),
      callService:
        ctx.callService &&
        (async (service, request) => {
          if (!isCurrentInstance) {
            throw new Error("Service call from a replaced panel instance");
          }
          return await ctx.callService!(service, request);
        }),
      subscribeAppSettings: ifCurrent(ctx.subscribeAppSettings),
      updatePanelSettingsEditor: ifCurrent(ctx.updatePanelSettingsEditor),
      setDefaultPanelTitle: ifCurrent(ctx.setDefaultPanelTitle),
      unstable_setAlert: ctx.unstable_setAlert && ifCurrent(ctx.unstable_setAlert),
      unstable_pausePlayback: (at) =>
        isCurrentInstance && ctx.unstable_pausePlayback?.(at) === true,
      unstable_keepLiveClip: async (args) =>
        isCurrentInstance ? await ctx.unstable_keepLiveClip?.(args) : undefined,
      unstable_setStepTopic: ctx.unstable_setStepTopic && ifCurrent(ctx.unstable_setStepTopic),
      unstable_setMessagePathDropConfig: ifCurrent(ctx.unstable_setMessagePathDropConfig),
      unstable_subscribeMessageRange: subscribeInstanceRange,
      subscribeMessageRange: subscribeInstanceRange,
      // Deprecated Foxglove name that older Foxglove extensions still call.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      UNSTABLE_subscribeMessageRange: subscribeInstanceRange,

      // eslint-disable-next-line @digitalis/no-getters-setters
      set onRender(renderFunction: RenderFn | undefined) {
        // A stale instance's cleanup (`onRender = undefined`) must not clear the new one's.
        if (isCurrentInstance) {
          setRenderFn(() => renderFunction);
        }
      },
    };
    initialStateUntilRef.current = performance.now() + INITIAL_STATE_MAX_MS;
    const onUnmount = initPanel(context);
    isPanelInitializedRef.current = true;

    return () => {
      if (onUnmount) {
        onUnmount();
      }
      isCurrentInstance = false;
      for (const cancel of rangeCancels) {
        cancel();
      }
      isPanelInitializedRef.current = false;
      // A removed panel never finishes its render: don't let playback wait for it
      abandonRenderRef.current?.();
      abandonRenderRef.current = undefined;
      panelElement.remove();
      advertisements.clear();
      setSubscriptions(panelId, []);
      getMessagePipelineContext().setPublishers(panelId, []);
    };
  }, [
    setSubscriptions,
    initPanel,
    layoutPanelId,
    panelId,
    partialExtensionContext,
    getMessagePipelineContext,
    configTooNew,
    playerIsInitializing,
    clearAlert,
    undelivered,
  ]);

  // Panels in a frame can't see the app's styles change
  useEffect(() => {
    panelContainerRef.current?.firstElementChild?.dispatchEvent(
      new CustomEvent(PANEL_THEME_CHANGE_EVENT),
    );
  }, [colorScheme]);

  // Drop this panel's preview time on unmount; no other panel can clear it.
  useEffect(
    () => () => {
      clearHoverValue(hoverComponentId);
    },
    [clearHoverValue, hoverComponentId],
  );

  // Clear this panel's alerts on unmount.
  useEffect(() => {
    const panelAlertIds = panelAlertIdsRef.current;
    return () => {
      for (const alertId of panelAlertIds) {
        clearAlert(`panel-alert:${panelId}:${alertId}`);
      }
      panelAlertIds.clear();
    };
  }, [panelId, clearAlert]);

  const style: CSSProperties = {};
  if (slowRender) {
    // Use an inset box-shadow rather than a border so the indicator doesn't shrink the content box.
    // A border would change this element's content size, triggering a panel ResizeObserver/relayout
    style.boxShadow = "inset 0 0 0 1px orange";
  }

  if (error) {
    throw error;
  }

  return (
    <div
      style={{
        alignItems: "stretch",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflow: "hidden",
        width: "100%",
        zIndex: 0,
        ...style,
      }}
    >
      <PanelToolbar />
      {configTooNew && <PanelConfigVersionError />}
      {props.children}
      <div style={{ flex: 1, overflow: "hidden" }} ref={panelContainerRef} />
    </div>
  );
}

export default PanelExtensionAdapter;
