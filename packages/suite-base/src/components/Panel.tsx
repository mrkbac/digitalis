// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import * as _ from "lodash-es";
import React, {
  ComponentType,
  MouseEventHandler,
  Profiler,
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useLatest, useMountedState, useShallowMemo } from "@digitalis/hooks";
import { Time } from "@digitalis/suite";
import { useConfigById } from "@digitalis/suite-base/PanelAPI";
import { useCompare } from "@digitalis/suite-base/components/Compare/CompareContext";
import { ComparedPanel } from "@digitalis/suite-base/components/Compare/ComparedPanel";
import {
  COMPARE_VIEW_CONFIG_KEY,
  CompareView,
  compareSupport,
} from "@digitalis/suite-base/components/Compare/compareView";
import { DockPanelContext } from "@digitalis/suite-base/components/DockPanelContext";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import classes from "@digitalis/suite-base/components/Panel.module.css";
import PanelContext, { COPY_ID_SUFFIX } from "@digitalis/suite-base/components/PanelContext";
import PanelErrorBoundary from "@digitalis/suite-base/components/PanelErrorBoundary";
import { MessagePathDropConfig } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import {
  PanelHoldMark,
  PanelHoldScope,
  usePanelHoldControl,
} from "@digitalis/suite-base/components/PanelHold/PanelHold";
import PanelLogs from "@digitalis/suite-base/components/PanelLogs";
import { PanelOverlay, PanelOverlayProps } from "@digitalis/suite-base/components/PanelOverlay";
import { PanelRoot } from "@digitalis/suite-base/components/PanelRoot";
import { NarrowToolbarSlotContext } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { PanelPlayerState } from "@digitalis/suite-base/components/PlayerStatus/PanelPlayerState";
import {
  SETTING_EXPRESSIONS_CONFIG_KEY,
  settingExpressions,
} from "@digitalis/suite-base/components/SettingExpressions/config";
import { loadPanelLogsHeight, savePanelLogsHeight } from "@digitalis/suite-base/components/helpers";
import {
  PanelContextType,
  PanelLog,
  PanelLogLevel,
  PanelStatics,
  GenericPanelProps,
} from "@digitalis/suite-base/components/types";
import { useFullscreenState } from "@digitalis/suite-base/components/useFullscreenState";
import {
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { TimelineInteractionStateContext } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import {
  useWorkspaceStore,
  WorkspaceStoreSelectors,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { usePanelDragHandle } from "@digitalis/suite-base/hooks/usePanelDragHandle";
import { useMessagePathDrop } from "@digitalis/suite-base/services/messagePathDragging";
import {
  clearPanelDrop,
  setPanelDropConfig,
} from "@digitalis/suite-base/services/messagePathDragging/panelDropRegistry";
import { OpenSiblingPanel, PanelConfig, SaveConfig } from "@digitalis/suite-base/types/panels";
import { configWithDefaults } from "@digitalis/suite-base/util/configWithDefaults";
import { shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";
import { getPanelIdForType, getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getSiblingGroup } from "@digitalis/suite-base/util/layoutTree";
import {
  findLayoutTree,
  getAllPanelIds,
  isContainerPanel,
  isTabPanel,
} from "@digitalis/suite-base/util/tabLayout";
import { duration } from "@digitalis/theme";
import { DeleteIcon, SplitColumnsIcon, SplitRowsIcon, TabIcon } from "@digitalis/theme/src/icons";

// Lazy so formulas stay out of the startup bundle. Until then the settings have their last values.
const ApplySettingExpressions = lazy(async () => ({
  default: (await import("./SettingExpressions/ApplySettingExpressions")).ApplySettingExpressions,
}));

const MAX_PANEL_LOGS = 1000;
/** How long after a linked setting changed a panel may save it, e.g. 3D after its debounce */
const FOLLOW_UP_SAVE_MS = 500;
const LOG_SEVERITY: Record<PanelLogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** For panels rendered outside of a <PanelLayout/> */
const FALLBACK_PANEL_ID = "$unknown_id";

// Copies of a panel never change its config or take drops: the panel itself does
const ignoreSaveConfig = (): void => {};
const ignoreMessagePathDropConfig = (): void => {};

/** Clicks a panel already handled, so the panels around it (Tab panels) ignore them. */
const panelHandledClicks = new WeakSet<Event>();

/**
 * Wrap a panel in an error boundary and flex box, supplying its saved config and saveConfig.
 * Use `export default Panel(MyPanelComponent)`; tests can override the saved config
 * with `<MyPanel config={…} />`.
 */
export default function Panel<
  Config extends PanelConfig,
  PanelProps extends { config: Config; saveConfig: SaveConfig<Config> },
>(
  PanelComponent: ComponentType<PanelProps> & PanelStatics<Config>,
): ComponentType<GenericPanelProps<Config> & Omit<PanelProps, "config" | "saveConfig">> &
  PanelStatics<Config> {
  /** Bind one panel instance to its saved configuration, controls, logs, and selection state. */
  function ConnectedPanel(props: GenericPanelProps<Config>) {
    const [logs, setLogs] = useState<PanelLog[]>([]);
    const [showLogs, setShowLogs] = useState(false);

    const nextLogId = useRef(0);
    const getMessagePipeline = useMessagePipelineGetter();
    // Latest formatter without changing addLog's identity: panels re-initialize when it changes
    const formatTime = useLatest(useAppTimeFormat().formatTime);
    const addLog = useCallback(
      (level: PanelLogLevel, message: string, error?: Error, time?: Time) => {
        // Stamp entries with the recording time, so they line up with the data and the timeline
        const recordingTime = time ?? getMessagePipeline().playerState.activeData?.currentTime;
        const timestamp =
          recordingTime != undefined
            ? formatTime.current(recordingTime)
            : new Date().toLocaleTimeString();
        setLogs((prev) => {
          const last = prev.at(-1);
          // Fold an identical repeat into the previous row so a noisy source can't flood the log
          if (
            last?.level === level &&
            last.message === message &&
            last.error == undefined &&
            !error
          ) {
            return [...prev.slice(0, -1), { ...last, timestamp, count: (last.count ?? 1) + 1 }];
          }
          // Keep only the newest entries: an unbounded log copies an ever-growing array per append
          return [
            ...prev.slice(-(MAX_PANEL_LOGS - 1)),
            { id: nextLogId.current++, timestamp, level, message, error },
          ];
        });
      },
      [formatTime, getMessagePipeline],
    );
    const logSeverity = useMemo(() => {
      let severity: PanelLogLevel | undefined;
      for (const { level } of logs) {
        if (severity == undefined || LOG_SEVERITY[level] > LOG_SEVERITY[severity]) {
          severity = level;
        }
      }
      return severity;
    }, [logs]);
    const logRenderError = useCallback(
      (message: string, error?: Error) => {
        addLog("error", message, error);
      },
      [addLog],
    );
    const { childId = FALLBACK_PANEL_ID, overrideConfig, ...otherProps } = props;
    const isMounted = useMountedState();

    const {
      selectedPanelIds,
      setSelectedPanelIds,
      selectAllPanels,
      togglePanelSelected,
      getSelectedPanelIds,
    } = useSelectedPanels();

    const isSelected = useMemo(
      () => selectedPanelIds.includes(childId),
      [childId, selectedPanelIds],
    );
    const numSelectedPanelsIfSelected = useMemo(
      () => (isSelected ? selectedPanelIds.length : 0),
      [isSelected, selectedPanelIds],
    );

    const {
      savePanelConfigs,
      updatePanelConfigs,
      groupPanels,
      closePanel,
      splitPanel,
      swapPanel,
      addPanel,
      getCurrentLayoutState,
    } = useCurrentLayoutActions();

    const [quickActionsKeyPressed, setQuickActionsKeyPressed] = useState(false);
    const [fullscreen, setFullscreen] = useState(false);
    const [fullscreenSourceRect, setFullscreenSourceRect] = useState<DOMRect | undefined>(
      undefined,
    );
    const [hasFullscreenDescendant, _setHasFullscreenDescendant] = useState(false);
    const panelRootRef = useRef<HTMLDivElement>(null);
    const panelCatalog = usePanelCatalog();

    // There may be a parent panel (when a panel is in a tab).
    const parentPanelContext = useContext(PanelContext);
    const oneOffContext = useContext(OneOffPanelContext);
    const oneOff = oneOffContext != undefined;

    const type = PanelComponent.panelType;
    const needsPlayer =
      !isContainerPanel(childId) &&
      !["Notes", "GlobalVariableSliderPanel", "NodePlayground", "3D"].includes(type);
    const title = useMemo(
      () => panelCatalog.getPanelByType(type)?.title ?? "",
      [panelCatalog, type],
    );

    const defaultConfig = PanelComponent.defaultConfig;
    const [savedConfig, saveOwnConfig] = useConfigById<Config>(childId);
    // The panel saves the values of its linked settings itself, possibly a moment later
    const followsVariablesUntil = useRef(-Infinity);
    const endFollowUp = useCallback(() => {
      followsVariablesUntil.current = -Infinity;
    }, []);
    const onApplyExpressions = useCallback(() => {
      followsVariablesUntil.current = performance.now() + FOLLOW_UP_SAVE_MS;
      // What the user does next is a step of its own, here or in the settings
      window.addEventListener("pointerdown", endFollowUp, { capture: true, once: true });
      window.addEventListener("keydown", endFollowUp, { capture: true, once: true });
    }, [endFollowUp]);
    useEffect(() => {
      return () => {
        window.removeEventListener("pointerdown", endFollowUp, { capture: true });
        window.removeEventListener("keydown", endFollowUp, { capture: true });
      };
    }, [endFollowUp]);
    const saveConfig = useCallback<SaveConfig<Config>>(
      (config, options) => {
        const isFollowUp = performance.now() < followsVariablesUntil.current;
        saveOwnConfig(config, isFollowUp ? { ...options, isFollowUp } : options);
      },
      [saveOwnConfig],
    );
    const expressions = settingExpressions(savedConfig);

    const resetPanel = useCallback(() => {
      saveConfig(defaultConfig);
    }, [defaultConfig, saveConfig]);

    const filledConfig = useMemo(
      () => configWithDefaults(defaultConfig, savedConfig),
      [defaultConfig, savedConfig],
    );

    // PanelSettings needs useConfigById to return a complete config. If there is no saved config
    // (or it is an empty object), or if keys have been added to the default config since it was
    // previously saved, or a saved value has the wrong type, we save the default config provided
    // by the panel. This typically happens when a new panel is added and the layout does not yet
    // have a config. Even if this effect gets run more than once, we only need to save the default
    // config once.
    //
    // An empty object can occur when swapping a panel
    const savedDefaultConfig = useRef(false);
    useLayoutEffect(() => {
      if (savedDefaultConfig.current) {
        return;
      }

      const fillDefaults = (config: PanelConfig) => {
        savedDefaultConfig.current = true;
        savePanelConfigs({ configs: [{ id: childId, config }], fillsDefaults: true });
      };
      if (!savedConfig || Object.keys(savedConfig).length === 0) {
        fillDefaults(defaultConfig);
      } else if (
        Object.entries(defaultConfig).some(
          ([key, value]) => value != undefined && filledConfig[key] !== savedConfig[key],
        )
      ) {
        fillDefaults(filledConfig);
      }
    }, [childId, defaultConfig, filledConfig, savePanelConfigs, savedConfig]);

    const panelComponentConfig = useMemo(
      // Panels get plain values only
      () =>
        _.omit({ ...filledConfig, ...overrideConfig }, SETTING_EXPRESSIONS_CONFIG_KEY) as Config,
      [filledConfig, overrideConfig],
    );

    // Open a panel next to the current panel, of the specified `panelType`.
    // If such a panel already exists, we update it with the new props.
    const openSiblingPanel = useCallback<OpenSiblingPanel>(
      async ({ panelType: requestedType, siblingConfigCreator, updateIfExists }) => {
        const panelType = getPanelTypeFromId(requestedType); // extensions may use a former type
        const panelsState = getCurrentLayoutState().selectedLayout?.data;
        if (!panelsState) {
          return;
        }

        let siblingDefaultConfig: PanelConfig = {};

        // If we can lookup the sibling panel type, try to load the default config from the panel module
        const siblingPanelInfo = panelCatalog.getPanelByType(panelType);
        if (siblingPanelInfo) {
          const siblingModule = await siblingPanelInfo.module();
          if (!isMounted()) {
            return;
          }

          siblingDefaultConfig = siblingModule.default.defaultConfig;
        }

        // Try to find a sibling panel and update it with the `siblingConfig`
        if (updateIfExists) {
          const sibling = getSiblingGroup(findLayoutTree(panelsState, childId)?.tree, childId);
          const siblingId = sibling?.active ?? sibling?.panels[0];
          if (siblingId != undefined && getPanelTypeFromId(siblingId) === panelType) {
            const siblingConfig: PanelConfig = {
              ...siblingDefaultConfig,
              ...panelsState.configById[siblingId],
            };
            savePanelConfigs({
              configs: [
                {
                  id: siblingId,
                  config: siblingConfigCreator(siblingConfig),
                  defaultConfig: siblingDefaultConfig,
                },
              ],
            });
            return;
          }
        }

        // Otherwise, open new panel
        addPanel({
          id: getPanelIdForType(panelType),
          config: { ...siblingDefaultConfig, ...siblingConfigCreator(siblingDefaultConfig) },
          position: "right",
          targetPanelId: childId,
        });
      },
      [addPanel, childId, getCurrentLayoutState, isMounted, panelCatalog, savePanelConfigs],
    );

    const replacePanel = useCallback(
      (newPanelType: string, config: Record<string, unknown>) => {
        swapPanel({ originalId: childId, type: newPanelType, config });
      },
      [childId, swapPanel],
    );

    const timelineInteraction = useContext(TimelineInteractionStateContext);
    const focusPanel = useCallback(
      (event: React.SyntheticEvent<HTMLDivElement>) => {
        const target = event.target as Element;
        // Pressing a panel in a Tab makes the browser focus the Tab's container around that panel,
        // as a canvas can't take the focus. That must not take the panel focus from the pressed one.
        if (event.type === "focus" && target.querySelector("[data-panel-id]")) {
          return;
        }
        // Capture before chart gestures stop propagation, and only focus the innermost panel.
        if (target.closest("[data-panel-id]") === event.currentTarget) {
          timelineInteraction?.getState().setFocusedPanel(childId);
        }
      },
      [childId, timelineInteraction],
    );
    useEffect(
      () => () => {
        timelineInteraction?.getState().clearFocusedPanel(childId);
      },
      [childId, timelineInteraction],
    );

    const panelSettingsOpen = useWorkspaceStore(WorkspaceStoreSelectors.selectPanelSettingsOpen);

    const onPanelRootClick: MouseEventHandler<HTMLDivElement> = useCallback(
      (e) => {
        // A click on a panel inside a Tab panel bubbles up to the Tab panel; it belongs to the
        // innermost panel only. React bubbles through the panel tree (also from portals such as
        // the context menu), so the first panel to see a click takes it.
        if (panelHandledClicks.has(e.nativeEvent)) {
          return;
        }
        panelHandledClicks.add(e.nativeEvent);
        if (panelSettingsOpen) {
          // Allow clicking with no modifiers to select a panel (and deselect others) when panel
          // settings are open. A click on a Tab panel itself is on its tab strip: switching tabs
          // keeps the settings shown (PanelSettings moves on if they were for the hidden tab).
          if (!isTabPanel(childId)) {
            setSelectedPanelIds([childId]);
          }
        } else if (e.metaKey || e.shiftKey || isSelected) {
          togglePanelSelected(childId);
        }
      },
      [childId, togglePanelSelected, isSelected, setSelectedPanelIds, panelSettingsOpen],
    );

    const groupSelectedPanels = useCallback(() => {
      groupPanels({ targetPanelId: childId, panelIds: getSelectedPanelIds() });
    }, [childId, getSelectedPanelIds, groupPanels]);

    const removePanel = useCallback(() => {
      closePanel({ id: childId });
    }, [childId, closePanel]);

    const split = useCallback(
      (id: string, direction: "row" | "column") => {
        const config = getCurrentLayoutState().selectedLayout?.data?.configById[id] ?? {};
        splitPanel({ id, direction, config });
      },
      [getCurrentLayoutState, splitPanel],
    );

    // Inside a dock layout, maximize the group so its tabs and content expand together.
    const dock = useContext(DockPanelContext);
    // The bottom bar shows one panel at a time and marks it, and a quick panel fills a phone's
    // screen: no selection border. A narrow window that tiles (a pop-out is open) keeps it.
    // Nor does a peek have one: its panel has no settings to select it for.
    const narrowWindow = useNarrowWindow();
    const narrow =
      useContext(NarrowToolbarSlotContext) != undefined ||
      (oneOff && narrowWindow) ||
      oneOffContext?.isPeek === true;
    const subscribeDockMaximized = useCallback(
      (onChange: () => void) => {
        const sub = dock?.containerApi.onDidMaximizedGroupChange(onChange);
        return () => sub?.dispose();
      },
      [dock],
    );
    const dockMaximized = useSyncExternalStore(
      subscribeDockMaximized,
      () => dock?.api.isMaximized() ?? false,
    );

    const { enterFullscreen, exitFullscreen } = useMemo(
      () =>
        dock
          ? {
              // A panel in a Tab panel only maximizes inside the tab's own dock, so maximize the
              // Tab panel too.
              enterFullscreen: () => {
                dock.api.maximize();
                parentPanelContext?.enterFullscreen();
              },
              exitFullscreen: () => {
                dock.api.exitMaximized();
                parentPanelContext?.exitFullscreen();
              },
            }
          : {
              enterFullscreen: () => {
                setFullscreenSourceRect(panelRootRef.current?.getBoundingClientRect());
                setFullscreen(true);

                // When entering fullscreen for a panel within a tab, we need to adjust the ancestor
                // tab(s)'s z-index to have our panel properly overlay other panels outside the tab.
                parentPanelContext?.setHasFullscreenDescendant(true);
              },
              exitFullscreen: () => {
                // Don't clear fullscreenSourceRect or hasFullscreenDescendant, they are needed during the exit transition
                setFullscreen(false);
              },
            },
      [dock, parentPanelContext],
    );
    const isFullscreen = dock ? dockMaximized : fullscreen;

    const setHasFullscreenDescendant = useCallback(
      // eslint-disable-next-line @digitalis/no-boolean-parameters
      (value: boolean) => {
        _setHasFullscreenDescendant(value);
        parentPanelContext?.setHasFullscreenDescendant(value);
      },
      [parentPanelContext],
    );
    const fullscreenState = useFullscreenState({
      isFullscreen: fullscreen,
      root: panelRootRef,
      // As long as the transition in PanelRoot
      exitDuration: duration.quick,
      onExited: () => {
        setHasFullscreenDescendant(false);
      },
    });

    const {
      isDragging,
      isOver,
      isValidTarget,
      connectMessagePathDropTarget,
      dropMessage,
      setMessagePathDropConfig: setLocalMessagePathDropConfig,
      // Panels without a real id must not share an owner id, or they'd reject each other's drags.
    } = useMessagePathDrop(childId === FALLBACK_PANEL_ID ? undefined : childId);

    // Also register the drop config globally so the topic list can drop onto this panel on double-click
    const setMessagePathDropConfig = useCallback(
      (config: MessagePathDropConfig | undefined) => {
        setLocalMessagePathDropConfig(config);
        setPanelDropConfig(childId, config);
      },
      [childId, setLocalMessagePathDropConfig],
    );
    // A drop queued for this panel (open_in_panel) waits for the remount when the panel unmounts
    // before it has loaded, e.g. as the next new panel reshapes the layout. Closed, or its layout
    // left (a copy holds the same panel ids), it goes too.
    useEffect(() => {
      const layoutId = getCurrentLayoutState().selectedLayout?.id;
      return () => {
        const { selectedLayout } = getCurrentLayoutState();
        if (
          selectedLayout?.id === layoutId &&
          selectedLayout?.data != undefined &&
          getAllPanelIds(selectedLayout.data).includes(childId)
        ) {
          setPanelDropConfig(childId, undefined);
        } else {
          clearPanelDrop(childId);
        }
      };
    }, [childId, getCurrentLayoutState]);

    // We use two separate sets of key handlers because the panel context and exitFullScreen
    // change often and invalidate our key handlers during user interactions.
    const { keyUpHandlers, keyDownHandlers } = useMemo(() => {
      const showQuickActions = ({ ctrlKey, metaKey }: KeyboardEvent) => {
        // Ctrl+` belongs to the browser or VS Code (terminal)
        if (ctrlKey || metaKey) {
          return false;
        }
        setQuickActionsKeyPressed(true);
        return true;
      };
      return {
        keyUpHandlers: {
          Backquote: () => {
            setQuickActionsKeyPressed(false);
          },
          "~": () => {
            setQuickActionsKeyPressed(false);
          },
        },
        keyDownHandlers: {
          ...shortcutKeyHandlers(APP_SHORTCUTS, { "app.selectAllPanels": selectAllPanels }),
          Backquote: showQuickActions,
          "~": showQuickActions,
          Escape: () => {
            if (numSelectedPanelsIfSelected > 1) {
              setSelectedPanelIds([]);
            }
          },
        },
      };
    }, [selectAllPanels, numSelectedPanelsIfSelected, setSelectedPanelIds]);

    const fullScreenKeyHandlers = useMemo(
      () => ({
        Escape: () => {
          exitFullscreen();
        },
      }),
      [exitFullscreen],
    );

    const panelRootCallbackRef = useCallback(
      (el: HTMLDivElement | null) => {
        panelRootRef.current = el;
        return connectMessagePathDropTarget(el);
      },
      [connectMessagePathDropTarget],
    );

    const otherPanelProps = useShallowMemo(otherProps);
    const childProps = useMemo(
      // We have to lie to TypeScript with "as PanelProps" because the "PanelProps extends {...}"
      // constraint technically allows the panel to require the types of config/saveConfig be more
      // specific types that aren't satisfied by the functions we pass in
      () =>
        ({
          config: panelComponentConfig,
          saveConfig,
          ...otherPanelProps,
        }) as PanelProps,
      [otherPanelProps, panelComponentConfig, saveConfig],
    );
    const { hold, toggleHold, endHold } = usePanelHoldControl();
    const panel = useMemo(() => <PanelComponent {...childProps} />, [childProps]);
    // The panels in a container are held one by one
    const child = isContainerPanel(childId) ? (
      panel
    ) : (
      <PanelHoldScope hold={hold} endHold={endHold}>
        {panel}
      </PanelHoldScope>
    );

    // While recordings are compared: the panel shows one of them, or every one of them through
    // read-only copies of itself (see ComparedPanel)
    const compare = useCompare();
    const support = useMemo(
      () => compareSupport(type, panelComponentConfig),
      [panelComponentConfig, type],
    );
    const copiedPanel = useMemo(
      () => <PanelComponent {...childProps} saveConfig={ignoreSaveConfig} />,
      [childProps],
    );
    const copy = (
      <PanelHoldScope hold={hold} endHold={endHold}>
        {copiedPanel}
      </PanelHoldScope>
    );

    const renderCount = useRef(0);

    const perfInfo = useRef<HTMLDivElement>(null);
    const quickActionsOverlayRef = useRef<HTMLDivElement>(null);
    const onDragStart = useCallback(() => {
      // Temporarily hide the overlay so that the panel can be shown as the drag preview image --
      // even though the overlay is a sibling rather than a child, Chrome still includes it in the
      // preview if it is visible. Changing the appearance in the next React render cycle is not
      // enough; it actually needs to happen during the dragstart event.
      // https://bugs.chromium.org/p/chromium/issues/detail?id=1203107
      const overlay = quickActionsOverlayRef.current;
      if (overlay) {
        overlay.style.opacity = "0";
        setTimeout(() => (overlay.style.opacity = "1"), 0);
      }
    }, []);
    const connectDragHandle = usePanelDragHandle(onDragStart);

    // A Tab or Stack panel holds other panels: an overlay over it would cover them and take their
    // drops.
    const showDropOverlay = isDragging && !isContainerPanel(childId);
    const panelOverlayProps = useMemo(() => {
      const overlayProps: PanelOverlayProps = {
        open:
          showDropOverlay ||
          quickActionsKeyPressed ||
          (isSelected && numSelectedPanelsIfSelected > 1),
        variant: undefined,
        highlightMode: undefined,
        actions: undefined,
        dropMessage,
      };

      if (showDropOverlay && !isValidTarget) {
        overlayProps.variant = "invalidDropTarget";
      }
      if (showDropOverlay && isOver) {
        overlayProps.variant = "validDropTarget";
      }
      if (isSelected && numSelectedPanelsIfSelected > 1) {
        overlayProps.onClickAway = () => {
          setSelectedPanelIds([]);
        };
        overlayProps.variant = "selected";
        overlayProps.highlightMode = "all";
        overlayProps.actions = [
          {
            key: "group",
            text: "Group as tabs",
            icon: <TabIcon fontSize="small" />,
            onClick: groupSelectedPanels,
          },
        ];
      }
      if (quickActionsKeyPressed) {
        overlayProps.variant = "selected";
        overlayProps.highlightMode = "active";
      }
      if (quickActionsKeyPressed) {
        overlayProps.actions = [
          {
            key: "splitDown",
            text: "Split down",
            icon: <SplitRowsIcon fontSize="small" />,
            onClick: () => {
              split(childId, "column");
            },
          },
          {
            key: "splitRight",
            text: "Split right",
            icon: <SplitColumnsIcon fontSize="small" />,
            onClick: () => {
              split(childId, "row");
            },
          },
          {
            key: "remove",
            text: "Remove",
            icon: <DeleteIcon fontSize="small" />,
            color: "error",
            onClick: removePanel,
          },
        ];
      }
      return overlayProps;
    }, [
      childId,
      dropMessage,
      groupSelectedPanels,
      isOver,
      isSelected,
      isValidTarget,
      numSelectedPanelsIfSelected,
      quickActionsKeyPressed,
      removePanel,
      setSelectedPanelIds,
      showDropOverlay,
      split,
    ]);

    const panelContextValue: PanelContextType<PanelConfig> = {
      type,
      id: childId,
      title,
      config: panelComponentConfig,
      saveConfig: saveConfig as SaveConfig<PanelConfig>,
      updatePanelConfigs,
      openSiblingPanel,
      replacePanel,
      enterFullscreen,
      exitFullscreen,
      setHasFullscreenDescendant,
      isFullscreen,
      hold,
      toggleHold:
        isContainerPanel(childId) || oneOffContext?.isPeek === true ? undefined : toggleHold,
      // Dragging moves a panel within the layout, which a one-off panel isn't in (it has Pin instead)
      connectToolbarDragHandle: oneOff ? undefined : connectDragHandle,
      setMessagePathDropConfig,
      showLogs,
      setShowLogs: ({ show }) => {
        setShowLogs(show);
      },
      log: addLog,
      logCount: logs.length,
      logSeverity,
    };
    const panelBody =
      compare && support.mode !== "none" ? (
        <ComparedPanel
          compare={compare}
          support={support}
          view={panelComponentConfig[COMPARE_VIEW_CONFIG_KEY] as CompareView | undefined}
          panel={child}
          copy={
            <PanelContext.Provider
              value={{
                ...panelContextValue,
                id: `${childId}${COPY_ID_SUFFIX}`,
                saveConfig: ignoreSaveConfig,
                setMessagePathDropConfig: ignoreMessagePathDropConfig,
                connectToolbarDragHandle: undefined,
              }}
            >
              {copy}
            </PanelContext.Provider>
          }
        />
      ) : (
        child
      );

    return (
      <Profiler
        id={childId}
        onRender={(_id, _phase, actualDuration, _baseDuration, _startTime, _commitTime) => {
          if (perfInfo.current) {
            perfInfo.current.innerText = `${++renderCount.current}\n${actualDuration.toFixed(1)}ms`;
          }
        }}
      >
        <PanelContext.Provider value={panelContextValue}>
          <KeyListener global keyUpHandlers={keyUpHandlers} keyDownHandlers={keyDownHandlers} />
          {isFullscreen && <KeyListener global keyDownHandlers={fullScreenKeyHandlers} />}
          <PanelRoot
            onClick={onPanelRootClick}
            onPointerDownCapture={focusPanel}
            onWheelCapture={focusPanel}
            onFocusCapture={focusPanel}
            hasFullscreenDescendant={hasFullscreenDescendant}
            fullscreenState={fullscreenState}
            sourceRect={fullscreenSourceRect}
            selected={(isSelected && !narrow) || (isDragging && isValidTarget && isOver)}
            data-testid={cx("panel-mouseenter-container", childId)}
            data-panel-id={childId}
            ref={panelRootCallbackRef}
          >
            {!isFullscreen && (
              <PanelOverlay
                {...panelOverlayProps}
                ref={(el) => {
                  quickActionsOverlayRef.current = el;
                  return connectDragHandle?.(el);
                }}
              />
            )}

            <PanelErrorBoundary
              onRemovePanel={removePanel}
              onResetPanel={resetPanel}
              onLogError={logRenderError}
            >
              {panelBody}
              {expressions.length > 0 && (
                <Suspense>
                  <ApplySettingExpressions
                    panelId={childId}
                    expressions={expressions}
                    onApply={onApplyExpressions}
                  />
                </Suspense>
              )}
            </PanelErrorBoundary>
            {/* Containers hold panels that show it themselves */}
            {needsPlayer && <PanelPlayerState />}
            {hold && <PanelHoldMark hold={hold} onResume={toggleHold} />}
            {process.env.NODE_ENV !== "production" && (
              <div className={classes.perfInfo} ref={perfInfo} />
            )}

            {showLogs ? (
              <PanelLogs
                logs={logs}
                initialHeight={loadPanelLogsHeight()}
                onClose={() => {
                  setShowLogs(false);
                }}
                onClear={() => {
                  setLogs([]);
                }}
                onHeightChange={savePanelLogsHeight}
              />
            ) : undefined}
          </PanelRoot>
        </PanelContext.Provider>
      </Profiler>
    );
  }

  return Object.assign(React.memo(ConnectedPanel), {
    defaultConfig: PanelComponent.defaultConfig,
    panelType: PanelComponent.panelType,
    displayName: `Panel(${PanelComponent.displayName ?? PanelComponent.name})`,
  });
}
