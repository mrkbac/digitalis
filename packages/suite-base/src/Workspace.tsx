// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { Time } from "@foxglove/rostime";
import { t } from "i18next";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { pushAll } from "@digitalis/den/collection";
import { useLatest } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { AppSetting } from "@digitalis/suite-base/AppSetting";
import classes from "@digitalis/suite-base/Workspace.module.css";
import { ClipPanels } from "@digitalis/suite-base/components/AgentChat/ClipPanels";
import {
  useAgentStatus,
  useAgentTabShown,
} from "@digitalis/suite-base/components/AgentChat/agentStatus";
import { AlertsList } from "@digitalis/suite-base/components/AlertList/AlertsList";
import { AppBar } from "@digitalis/suite-base/components/AppBar";
import { AttachmentList } from "@digitalis/suite-base/components/Attachments/AttachmentList";
import { useToggleColorScheme } from "@digitalis/suite-base/components/ColorSchemeThemeProvider";
import { CommandPaletteHost } from "@digitalis/suite-base/components/CommandPalette/CommandPaletteHost";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { LayoutShortcutListener } from "@digitalis/suite-base/components/CommandPalette/layoutShortcuts";
import { useCompareDialog } from "@digitalis/suite-base/components/Compare/compareDialogStore";
import {
  DataSourceDialog,
  DataSourceDialogItem,
} from "@digitalis/suite-base/components/DataSourceDialog/DataSourceDialog";
import type { StartHandle } from "@digitalis/suite-base/components/DataSourceDialog/Start";
import DocumentDropListener from "@digitalis/suite-base/components/DocumentDropListener";
import { EventsList } from "@digitalis/suite-base/components/EventsList";
import { GoToHost } from "@digitalis/suite-base/components/GoTo/GoToHost";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { KeyboardShortcuts } from "@digitalis/suite-base/components/KeyboardShortcuts/KeyboardShortcuts";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import LayoutBrowser from "@digitalis/suite-base/components/LayoutBrowser";
import { LiveRecordingsDialog } from "@digitalis/suite-base/components/LiveRecordingsDialog";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectIsPlaying,
  selectPausePlayback,
  selectPlayerId,
  selectPlayerPresence,
  selectRecordingFiles,
  selectSeekPlayback,
  selectStartPlayback,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { MonitorSetupProvider } from "@digitalis/suite-base/components/MonitorSetupContext";
import { OneOffPanelHost } from "@digitalis/suite-base/components/OneOffPanel/OneOffPanelHost";
import {
  PanelGuide,
  usePanelGuideStore,
} from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import PanelLayout from "@digitalis/suite-base/components/PanelLayout";
import PanelSettings from "@digitalis/suite-base/components/PanelSettings";
import { COMPACT_PANELS_ATTRIBUTE } from "@digitalis/suite-base/components/PanelToolbar/constants";
import PlaybackControls from "@digitalis/suite-base/components/PlaybackControls";
import { PanelPlayerState } from "@digitalis/suite-base/components/PlayerStatus/PanelPlayerState";
import { useRecordVideo } from "@digitalis/suite-base/components/RecordVideo/useRecordVideo";
import Sidebars from "@digitalis/suite-base/components/Sidebars";
import { SidebarItem } from "@digitalis/suite-base/components/Sidebars/types";
import SinglePanelLayout from "@digitalis/suite-base/components/SinglePanelLayout";
import Stack from "@digitalis/suite-base/components/Stack";
import { StudioLogsSettings } from "@digitalis/suite-base/components/StudioLogsSettings/StudioLogsSettings";
import { SyncAdapters } from "@digitalis/suite-base/components/SyncAdapters";
import { TopicList } from "@digitalis/suite-base/components/TopicList/TopicList";
import VariablesList from "@digitalis/suite-base/components/VariablesList";
import { WorkspaceDialogs } from "@digitalis/suite-base/components/WorkspaceDialogs";
import { useAnyPanelWindowOpen } from "@digitalis/suite-base/components/panelWindowStore";
import { AllowedFileExtensions } from "@digitalis/suite-base/constants/allowedFileExtensions";
import {
  SESSION_STORAGE_LAYOUT_LINK,
  SESSION_STORAGE_NARROW_SIDEBAR,
} from "@digitalis/suite-base/constants/browserStorageKeys";
import {
  LayoutID,
  useCurrentLayoutActions,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { EventsStore, useEvents } from "@digitalis/suite-base/context/EventsContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import {
  LeftSidebarItemKey,
  RightSidebarItemKey,
  WorkspaceContextStore,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";
import useAlertCount from "@digitalis/suite-base/hooks/useAlertCount";
import { useAutomaticLayout } from "@digitalis/suite-base/hooks/useAutomaticLayout";
import { useHandleFiles } from "@digitalis/suite-base/hooks/useHandleFiles";
import { useLaunchActions } from "@digitalis/suite-base/hooks/useLaunchActions";
import { useLayoutTransfer } from "@digitalis/suite-base/hooks/useLayoutTransfer";
import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { useOfferOverview } from "@digitalis/suite-base/hooks/useOfferOverview";
import { useSaveSessionBeforeReload } from "@digitalis/suite-base/hooks/useSaveSessionBeforeReload";
import { useScreenWakeLock } from "@digitalis/suite-base/hooks/useScreenWakeLock";
import useSeekTimeFromCLI from "@digitalis/suite-base/hooks/useSeekTimeFromCLI";
import {
  playerSourceKey,
  takeResumePlayback,
} from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";
import { isLocalFileSource } from "@digitalis/suite-base/hooks/useStateToURLSynchronization";
import { useStructureItemsStoreManager } from "@digitalis/suite-base/panels/Plot/hooks/useStructureItemsStoreManager";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import { layoutIsShared } from "@digitalis/suite-base/services/ILayoutStorage";
import { WorkspaceProps } from "@digitalis/suite-base/types";
import { showToast, closeToast } from "@digitalis/suite-base/ui/toast";
import { useAppLaunch } from "@digitalis/suite-base/util/appLaunch";
import { parseAppURLState } from "@digitalis/suite-base/util/appURLState";
import useBroadcast from "@digitalis/suite-base/util/broadcast/useBroadcast";
import { recordingName } from "@digitalis/suite-base/util/compareSides";
import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";
import { isPageReload } from "@digitalis/suite-base/util/isPageReload";
import { shortcutKeyHandlers, shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { lastFileToRestore } from "@digitalis/suite-base/util/lastFileSource";
import { launchActionFromUrl, useLaunchAction } from "@digitalis/suite-base/util/launchAction";
import { guidePageOf, isLink, launchedPage } from "@digitalis/suite-base/util/launchLink";
import { basename, extname } from "@digitalis/suite-base/util/path";
import { keepOpenSource, pwaProtocolUrl } from "@digitalis/suite-base/util/pwaProtocolUrl";
import { recentFileTitle } from "@digitalis/suite-base/util/recentSources";
import { offerPickAgain, REOPEN_LAST_FILE_KEY } from "@digitalis/suite-base/util/reopenFiles";
import { decodeSharedLayout, sharedLayoutFromHash } from "@digitalis/suite-base/util/shareLink";
import { removeStartScreen, startsOnWorkspace } from "@digitalis/suite-base/util/startScreen";
import { whenIdle } from "@digitalis/suite-base/util/whenIdle";

import { useWorkspaceActions } from "./context/Workspace/useWorkspaceActions";
import { severityToBadgeColor } from "./utils";

const log = Logger.getLogger(__filename);

/** Layout.from of layouts installed from a `?layoutUrl=` or `#layout=` link. */
const LAYOUT_FROM_LINK = "link";

/** How long the panels of a link may take before the app shows without them. */
const MAX_START_SCREEN_WAIT_MS = 500;

// Loaded once a comparison is edited, so it costs nothing at startup
const CompareDialog = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/Compare/CompareDialog")).CompareDialog,
}));
const RecordVideoDialog = lazy(
  async () => await import("@digitalis/suite-base/components/RecordVideo/RecordVideoDialog"),
);

const LazyLayoutHistoryList = lazy(
  async () => await import("@digitalis/suite-base/components/LayoutHistoryList/LayoutHistoryList"),
);

// The agent chat (with its markdown renderer) loads when its tab opens, not at startup
const LazyAgentChat = lazy(
  async () => await import("@digitalis/suite-base/components/AgentChat/AgentChat"),
);
// Offers the agent's tools to browser agents (`window.digitalisTools`, and WebMCP).
// Large, so it waits until the app has drawn.
const LazyWebMcp = lazy(async () => {
  await whenIdle(2000);
  return await import("@digitalis/suite-base/components/AgentChat/WebMcp");
});

function AgentChat(): React.JSX.Element {
  return (
    <Suspense fallback={undefined}>
      <LazyAgentChat />
    </Suspense>
  );
}

function LayoutHistoryList(): React.JSX.Element {
  return (
    <Suspense fallback={undefined}>
      <LazyLayoutHistoryList />
    </Suspense>
  );
}

const selectPlayerIsPresent = ({ playerState }: MessagePipelineContext) =>
  playerState.presence !== PlayerPresence.NOT_PRESENT;
const selectPlayUntil = (ctx: MessagePipelineContext) => ctx.playUntil;
const selectHasAttachments = (ctx: MessagePipelineContext) =>
  selectRecordingFiles(ctx)?.some((file) => file.attachments.length > 0) ?? false;
const selectEventsSupported = (store: EventsStore) => store.eventsSupported;
const selectSelectEvent = (store: EventsStore) => store.selectEvent;

const selectWorkspaceDataSourceDialog = (store: WorkspaceContextStore) => store.dialogs.dataSource;
const selectWorkspaceLeftSidebarItem = (store: WorkspaceContextStore) => store.sidebars.left.item;
const selectWorkspaceLeftSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.left.open;
const selectWorkspaceLeftSidebarSize = (store: WorkspaceContextStore) => store.sidebars.left.size;
const selectWorkspaceRightSidebarItem = (store: WorkspaceContextStore) => store.sidebars.right.item;
const selectWorkspaceRightSidebarOpen = (store: WorkspaceContextStore) => store.sidebars.right.open;
const selectWorkspaceRightSidebarSize = (store: WorkspaceContextStore) => store.sidebars.right.size;

function readNarrowSidebar(): string | undefined {
  try {
    return sessionStorage.getItem(SESSION_STORAGE_NARROW_SIDEBAR) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeNarrowSidebar(page: "left" | "right" | "" | undefined): void {
  try {
    if (page == undefined) {
      sessionStorage.removeItem(SESSION_STORAGE_NARROW_SIDEBAR);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_NARROW_SIDEBAR, page);
    }
  } catch {
    // Blocked storage: a reload starts on the panels
  }
}

/** The layout link this tab installed from the address, and the layout made from it */
type InstalledLayoutLink = { url: string; id: LayoutID };

function readInstalledLayoutLink(): InstalledLayoutLink | undefined {
  try {
    const stored = sessionStorage.getItem(SESSION_STORAGE_LAYOUT_LINK);
    return stored != undefined ? (JSON.parse(stored) as InstalledLayoutLink) : undefined;
  } catch {
    return undefined;
  }
}

function writeInstalledLayoutLink(link: InstalledLayoutLink | undefined): void {
  try {
    if (!link) {
      sessionStorage.removeItem(SESSION_STORAGE_LAYOUT_LINK);
      return;
    }
    sessionStorage.setItem(SESSION_STORAGE_LAYOUT_LINK, JSON.stringify(link)!);
  } catch {
    // Blocked storage: a reload installs the link's layout again
  }
}

/** The app state a launch link asks for (a PWA protocol launch carries it in `protocol`). */
function deepLinkUrlState(deepLink: string) {
  const url = new URL(deepLink);
  if (url.searchParams.has("protocol")) {
    const protocolURL = pwaProtocolUrl(deepLink, new URL(window.location.href));
    return protocolURL ? parseAppURLState(protocolURL) : undefined;
  }
  return parseAppURLState(url);
}

/**
 * Phone Back from the workspace closes the source, as its close button does, and returns to the
 * Open screen instead of leaving the app. Its own component rendered before the rest of the
 * workspace: React runs effects children first, so a sidebar or panel page shown together with the
 * workspace (leaving the Open screen) would otherwise get the lower history entry and Back would
 * skip it.
 */
function BackToOpenScreen({ workspaceShown }: { workspaceShown: boolean }): null {
  const { dataSource } = useWorkspaceActions().dialogActions;
  const { closeSource } = usePlayerSelection();
  const getMessagePipeline = useMessagePipelineGetter();
  useBackCloses({
    open: workspaceShown,
    onClose: () => {
      // Also cancels a source that is still opening
      closeSource();
      // With a source, the Open screen follows once its player is gone
      if (getMessagePipeline().playerState.presence === PlayerPresence.NOT_PRESENT) {
        dataSource.open("start");
      }
    },
  });
  return null;
}

/**
 * Applies a launch of the installed app that isn't a protocol launch while the app is open: a
 * shortcut of its icon, or a link that the browser opens in the app instead of a tab. The browser
 * only focuses the window (focus-existing), so the app has to go to the link itself.
 */
function openLaunchedPage(targetURL: string, appURL: URL, { isFirst }: { isFirst: boolean }): void {
  const page = launchedPage(targetURL, appURL);
  // The launch that started this page comes here too, and the page is already what it asks for
  const startURL = isFirst ? performance.getEntriesByType("navigation")[0]?.name : undefined;
  if (page == undefined || [appURL.href, startURL].includes(page.href)) {
    return;
  }
  const action = launchActionFromUrl(page);
  const guidePage = guidePageOf(page, appURL);
  if (action != undefined) {
    useLaunchAction.setState({ action });
  } else if (guidePage != undefined) {
    // In the app, over what is open: the guide's own page takes no launches
    usePanelGuideStore.setState({
      open: true,
      panelType: guidePage === "" ? undefined : guidePage,
    });
  } else if (isLink(page, appURL)) {
    const isSamePage = page.pathname === appURL.pathname && page.search === appURL.search;
    window.location.assign(page.href);
    if (isSamePage) {
      // Only the fragment (a shared layout) differs, which loads nothing by itself
      window.location.reload();
    }
  }
}

/** Keeps the active workspace mounted while applying file and protocol launch requests. */
function WorkspaceContent(props: WorkspaceProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<StartHandle>(null);
  const [layoutArea, setLayoutArea] = useState<HTMLDivElement | null>(null);
  const [panelBar, setPanelBar] = useState<HTMLDivElement | null>(null);
  const { availableSources, getSelectionCount, selectSource, selectedRecordings, selectedCompare } =
    usePlayerSelection();
  const playerPresence = useMessagePipeline(selectPlayerPresence);
  const { alertCount, highestSeverity } = useAlertCount();

  const dataSourceDialog = useWorkspaceStore(selectWorkspaceDataSourceDialog);
  const comparing = useCompareDialog((state) => state.draft != undefined);
  const recordingVideo = useRecordVideo((store) => store.state.phase !== "closed");
  const leftSidebarItem = useWorkspaceStore(selectWorkspaceLeftSidebarItem);
  const leftSidebarOpen = useWorkspaceStore(selectWorkspaceLeftSidebarOpen);
  const leftSidebarSize = useWorkspaceStore(selectWorkspaceLeftSidebarSize);
  const rightSidebarItem = useWorkspaceStore(selectWorkspaceRightSidebarItem);
  const rightSidebarOpen = useWorkspaceStore(selectWorkspaceRightSidebarOpen);
  const rightSidebarSize = useWorkspaceStore(selectWorkspaceRightSidebarSize);
  const { AppBarComponent = AppBar } = props;

  const play = useMessagePipeline(selectStartPlayback);
  const playUntil = useMessagePipeline(selectPlayUntil);
  const pause = useMessagePipeline(selectPausePlayback);
  const seek = useMessagePipeline(selectSeekPlayback);
  const isPlaying = useMessagePipeline(selectIsPlaying);
  useScreenWakeLock({ active: isPlaying });
  const getMessagePipeline = useMessagePipelineGetter();
  const getTimeInfo = useCallback(
    () => getMessagePipeline().playerState.activeData ?? {},
    [getMessagePipeline],
  );

  const layoutManager = useLayoutManager();
  const { parseAndInstallLayout } = useLayoutTransfer();
  const { setSelectedLayoutId } = useCurrentLayoutActions();

  const { dialogActions, sidebarActions } = useWorkspaceActions();
  const isLayoutPending = useAutomaticLayout();

  // The panels of a stored layout remove the start screen as soon as they are there (lazyPanel.tsx),
  // so that all appears at once. Those made for a recording have to wait for its topics.
  const isShownWithoutPanels = dataSourceDialog.open || isLayoutPending;
  useLayoutEffect(() => {
    // A source that the address got only now (a resumed session) finds the start page there instead
    if (isShownWithoutPanels || !startsOnWorkspace()) {
      removeStartScreen();
      return undefined;
    }
    const timer = setTimeout(removeStartScreen, MAX_START_SCREEN_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isShownWithoutPanels]);
  useOfferOverview();

  // A narrow window shows a sidebar as a page over the panels: it starts on the panels, and
  // opening one sidebar closes the other, which would otherwise hide under it. The ref compares
  // with the last render (sidebarActions also change with the data sources).
  const narrow = useNarrowWindow();
  // Swapping layouts would remount the panels and close their popped-out windows
  const panelWindowOpen = useAnyPanelWindowOpen();
  const lastSidebars = useRef({ narrow: false, left: false, right: false, dataSourceDialog });
  const sidebarsStarted = useRef(false);
  useEffect(() => {
    const last = lastSidebars.current;
    const isStart = !sidebarsStarted.current;
    sidebarsStarted.current = true;
    lastSidebars.current = {
      narrow,
      left: leftSidebarOpen,
      right: rightSidebarOpen,
      dataSourceDialog,
    };
    if (!narrow) {
      return;
    }
    if (!last.narrow) {
      // After a reload, the page this tab was on
      const page = isStart ? readNarrowSidebar() : undefined;
      sidebarActions.left.setOpen(page === "left");
      sidebarActions.right.setOpen(page === "right");
    } else if (leftSidebarOpen && rightSidebarOpen) {
      sidebarActions[last.left ? "left" : "right"].setOpen(false);
    } else if (
      dataSourceDialog.open &&
      dataSourceDialog !== last.dataSourceDialog &&
      rightSidebarOpen
    ) {
      // The right sidebar shows on the Open screen too and would hide it (the left one doesn't)
      sidebarActions.right.setOpen(false);
    }
  }, [narrow, leftSidebarOpen, rightSidebarOpen, dataSourceDialog, sidebarActions]);
  // After the effect above, which reads what the last page load wrote
  useEffect(() => {
    writeNarrowSidebar(
      narrow ? (rightSidebarOpen ? "right" : leftSidebarOpen ? "left" : "") : undefined,
    );
  }, [narrow, leftSidebarOpen, rightSidebarOpen]);

  const { handleFiles } = useHandleFiles({
    availableSources,
    selectSource,
    isPlaying,
    playerEvents: { play, pause },
  });

  // Store stable reference to avoid re-running effects unnecessarily
  const handleFilesRef = useRef<typeof handleFiles>(handleFiles);
  useLayoutEffect(() => {
    handleFilesRef.current = handleFiles;
  }, [handleFiles]);

  // file types we support for drag/drop
  const allowedDropExtensions = useMemo(() => {
    const extensions: string[] = [AllowedFileExtensions.FOXE, AllowedFileExtensions.JSON];
    for (const source of availableSources) {
      if (source.type === "file" && source.supportedFileTypes) {
        pushAll(extensions, source.supportedFileTypes);
      }
    }
    return extensions;
  }, [availableSources]);

  // Keys the panel tree below so it remounts when the player changes
  const playerId = useMessagePipeline(selectPlayerId);

  useStructureItemsStoreManager();

  const [enableDebugMode = false] = useAppConfigurationValue<boolean>(AppSetting.SHOW_DEBUG_PANELS);

  const [compactPanels = false] = useAppConfigurationValue<boolean>(AppSetting.COMPACT_PANELS);

  // Opening a source leaves the Open screen; closing one returns to it. A layout effect, so
  // neither the old panels nor an empty workspace flash in between. Only once per source: opened
  // over a recording that is still loading, or a robot that restarts, the screen stays. Every source
  // has its own message pipeline; the player's id also changes when a robot starts a new session.
  const lastPresence = useRef(playerPresence);
  const shownPipeline = useRef<typeof getMessagePipeline>(undefined);
  useLayoutEffect(() => {
    const last = lastPresence.current;
    lastPresence.current = playerPresence;
    if (
      playerPresence === PlayerPresence.PRESENT ||
      playerPresence === PlayerPresence.INITIALIZING
    ) {
      if (shownPipeline.current !== getMessagePipeline) {
        shownPipeline.current = getMessagePipeline;
        dialogActions.dataSource.close();
        closeToast(REOPEN_LAST_FILE_KEY);
      }
    } else if (
      playerPresence === PlayerPresence.NOT_PRESENT &&
      last !== PlayerPresence.NOT_PRESENT
    ) {
      shownPipeline.current = undefined;
      dialogActions.dataSource.open("start");
    }
  }, [dialogActions.dataSource, getMessagePipeline, playerPresence]);

  // A file opened without a handle (some browsers give none) can't come back by itself after a
  // reload. PlayerManager restores the others.
  const openFileRef = useLatest(dialogActions.openFile.open);
  useEffect(() => {
    const lastFile = lastFileToRestore();
    if (lastFile?.needsPick === true) {
      offerPickAgain(lastFile.title, () => {
        openFileRef.current().catch((error: unknown) => {
          log.error(error);
        });
      });
    }
  }, [openFileRef]);

  useEffect(() => {
    // Focus on page load to enable keyboard interaction.
    if (containerRef.current) {
      containerRef.current.focus();
    }
  }, []);

  const [launchedURL, setLaunchedURL] = useState<URL>();
  const initialLaunchURL = useRef(props.deepLinks?.[0]);
  const layoutRequest = useRef<AbortController>(undefined);
  useEffect(() => () => layoutRequest.current?.abort(), [launchedURL]);

  // One consumer handles both file and protocol launches; focus-existing never reloads the app.
  useEffect(() => {
    const initialProtocolURL = initialLaunchURL.current
      ? pwaProtocolUrl(initialLaunchURL.current, new URL(window.location.href))
      : undefined;
    if (initialProtocolURL) {
      window.history.replaceState(undefined, "", initialProtocolURL.href);
    }
    window.launchQueue?.setConsumer(async ({ files, targetURL }) => {
      const initialURL = initialLaunchURL.current;
      initialLaunchURL.current = undefined;
      if (files.length === 0 && targetURL != undefined && targetURL !== initialURL) {
        const appURL = new URL(window.location.href);
        const url = pwaProtocolUrl(targetURL, appURL);
        if (url && parseAppURLState(url)) {
          window.history.replaceState(undefined, "", keepOpenSource(url, appURL).href);
          setLaunchedURL(url);
        } else if (initialURL == undefined || !isPageReload()) {
          // Chrome before 151 repeats the last launch after a reload
          openLaunchedPage(targetURL, appURL, { isFirst: initialURL != undefined });
        }
      }
      // A file launch supersedes any protocol launch still waiting on its layout or seek.
      if (files.length > 0) {
        layoutRequest.current?.abort();
        setUnappliedTime({});
      }
      const fileHandles = files.filter((h): h is FileSystemFileHandle => h.kind === "file");
      if (fileHandles.length === 0) {
        return;
      }
      try {
        await handleFilesRef.current(
          await Promise.all(fileHandles.map(async (h) => await h.getFile())),
          fileHandles,
        );
      } catch (error) {
        log.error("Failed to open launched files", error);
        showToast("Failed to open the launched file", { variant: "error" });
      }
    });
    // The launch that started the page has waited for the consumer and is delivered at once. A
    // later one is new, even for the same link.
    const timer = setTimeout(() => {
      initialLaunchURL.current = undefined;
    }, 1000);
    return () => {
      clearTimeout(timer);
      window.launchQueue?.setConsumer(() => {});
    };
  }, []);

  // Launches from inside the app, e.g. a catalog entry with its layout, apply like a link.
  const appLaunchURL = useAppLaunch((state) => state.url);
  // Each in-app launch's `canSelect`, by its URL: other launches (files, links) have none.
  const launchGuards = useRef(new WeakMap<URL, () => boolean>());
  useEffect(() => {
    if (appLaunchURL) {
      const { canSelect } = useAppLaunch.getState();
      if (canSelect) {
        launchGuards.current.set(appLaunchURL, canSelect);
      }
      setLaunchedURL(appLaunchURL);
    }
  }, [appLaunchURL]);

  const dropHandler = useCallback(
    async ({ files, handles }: { files?: File[]; handles?: FileSystemFileHandle[] }) => {
      const filesArray = handles
        ? await Promise.all(handles.map(async (h) => await h.getFile()))
        : (files ?? []);

      void handleFiles(filesArray, handles);
    },
    [handleFiles],
  );

  const PanelSettingsSidebar = useMemo(() => {
    return function PanelSettingsSidebarImpl() {
      return <PanelSettings disableToolbar />;
    };
  }, []);

  const eventsSupported = useEvents(selectEventsSupported);
  // Events come from the recording's foxglove.Event topics, no account needed
  const showEventsTab = eventsSupported;

  const hasAttachments = useMessagePipeline(selectHasAttachments);

  const leftSidebarItems = useMemo(() => {
    const items = new Map<LeftSidebarItemKey, SidebarItem>([
      [
        "panel-settings",
        {
          title: t("workspace:panel"),
          component: PanelSettingsSidebar,
        },
      ],
      ["topics", { title: "Topics", component: TopicList }],
      [
        "alerts",
        {
          title: "Alerts",
          component: AlertsList,
          badge:
            alertCount > 0
              ? { count: alertCount, color: severityToBadgeColor(highestSeverity) }
              : undefined,
        },
      ],
      ["layouts", { title: "Layouts", component: LayoutBrowser }],
    ]);
    if (hasAttachments) {
      // Like the events tab, shown only when there is something to show.
      items.set("attachments", {
        title: t("workspace:attachments"),
        component: AttachmentList,
      });
    }
    return items;
  }, [PanelSettingsSidebar, alertCount, highestSeverity, hasAttachments]);

  const agentStatus = useAgentStatus((state) => state.status);
  const agentUnread = useAgentStatus((state) => state.unread);
  useAgentTabShown({ shown: rightSidebarOpen && rightSidebarItem === "agent" });
  // A panel's "Ask the agent" left a question to finish: show the agent.
  const agentAsked = useAgentStatus((state) => state.draft != undefined);
  useEffect(() => {
    if (agentAsked) {
      sidebarActions.right.selectItem("agent");
    }
  }, [agentAsked, sidebarActions.right]);
  const focusAgent = useCallback(() => {
    sidebarActions.right.selectItem("agent");
    useAgentStatus.setState((state) => ({ focusRequest: state.focusRequest + 1 }));
  }, [sidebarActions.right]);
  const rightSidebarItems = useMemo(() => {
    const items = new Map<RightSidebarItemKey, SidebarItem>([
      [
        "variables",
        {
          title: t("workspace:variables"),
          component: VariablesList,
        },
      ],
      ["layout-history", { title: t("workspace:layoutHistory"), component: LayoutHistoryList }],
      [
        "agent",
        {
          title: t("workspace:agent"),
          component: AgentChat,
          keepMounted: true,
          badge:
            agentStatus === "waiting"
              ? { color: "warning", label: t("workspace:agentWaiting") }
              : agentStatus === "working"
                ? { color: "primary", label: t("workspace:agentWorking") }
                : agentUnread
                  ? { color: "info", label: t("workspace:agentAnswered") }
                  : undefined,
        },
      ],
    ]);
    if (enableDebugMode) {
      items.set("logs-settings", {
        title: t("workspace:studioLogs"),
        component: StudioLogsSettings,
      });
    }
    if (showEventsTab) {
      items.set("events", {
        title: t("workspace:events"),
        component: EventsList,
      });
    }
    return items;
  }, [agentStatus, agentUnread, enableDebugMode, showEventsTab]);

  // Every sidebar tab, so a new one is in the command palette by itself
  useContributeCommands(() => {
    const tab = (key: string, { title }: SidebarItem, run: () => void) => ({
      id: `view.sidebar.${key}`,
      title: t("commandPalette:showSidebarTab", { tab: title }),
      group: t("commandPalette:groupView"),
      keywords: ["sidebar", key],
      run,
    });
    // The start page shows only the right sidebar
    const left = dataSourceDialog.open
      ? []
      : [...leftSidebarItems].map(([key, item]) =>
          tab(key, item, () => {
            sidebarActions.left.selectItem(key);
          }),
        );
    const right = [...rightSidebarItems].map(([key, item]) =>
      key === "agent"
        ? {
            ...tab(key, item, focusAgent),
            shortcut: shortcutLabel(APP_SHORTCUTS, "app.focusAgent"),
          }
        : tab(key, item, () => {
            sidebarActions.right.selectItem(key);
          }),
    );
    // Panel settings and layouts have commands of their own
    return [...left, ...right].filter(
      ({ id }) => id !== "view.sidebar.panel-settings" && id !== "view.sidebar.layouts",
    );
  });

  const toggleColorScheme = useToggleColorScheme();
  const openConnection = useCallback(() => {
    dialogActions.dataSource.open("start");
    // On a newly opened page the address field autofocuses.
    startRef.current?.focusAddress();
  }, [dialogActions.dataSource]);
  useLaunchActions({ openConnection, openFiles: handleFiles });
  const keyDownHandlers = useMemo(
    () =>
      shortcutKeyHandlers(APP_SHORTCUTS, {
        "app.toggleTheme": toggleColorScheme,
        "app.toggleLeftSidebar": () => {
          sidebarActions.left.setOpen((oldValue) => !oldValue);
        },
        "app.toggleRightSidebar": () => {
          sidebarActions.right.setOpen((oldValue) => !oldValue);
        },
        "app.focusAgent": focusAgent,
        "app.togglePanelSettings": () => {
          sidebarActions.left.selectItem(
            leftSidebarOpen && leftSidebarItem === "panel-settings" ? undefined : "panel-settings",
          );
        },
        "app.openConnection": openConnection,
        "app.openFile": () => {
          void dialogActions.openFile.open().catch((err: unknown) => {
            console.error(err);
          });
        },
      }),
    [
      dialogActions.openFile,
      focusAgent,
      leftSidebarItem,
      leftSidebarOpen,
      openConnection,
      sidebarActions.left,
      sidebarActions.right,
      toggleColorScheme,
    ],
  );

  const deepLink = props.deepLinks?.[0];
  // The layout a share link carries in its fragment (see util/shareLink), read once at launch.
  const [sharedLinkLayout] = useState(() => {
    try {
      return deepLink == undefined ? undefined : sharedLayoutFromHash(new URL(deepLink).hash);
    } catch {
      return undefined;
    }
  });
  const targetUrlState = useMemo(() => {
    if (launchedURL) {
      return parseAppURLState(launchedURL);
    }
    return deepLink ? deepLinkUrlState(deepLink) : undefined;
  }, [launchedURL, deepLink]);

  const [unappliedSourceArgs, setUnappliedSourceArgs] = useState<
    | {
        ds: string | undefined;
        dsParams: Record<string, string> | undefined;
        urls?: readonly string[];
        layoutUrl?: string;
        /** Whether a reload asks for this again, unlike a launch inside the app */
        isFromAddress?: boolean;
        canSelect?: () => boolean;
      }
    | undefined
  >(
    targetUrlState
      ? {
          ds: targetUrlState.ds,
          dsParams: targetUrlState.dsParams,
          urls: targetUrlState.dsParamsArray?.urls,
          layoutUrl: targetUrlState.layoutUrl,
          isFromAddress: true,
        }
      : undefined,
  );
  const [unappliedTime, setUnappliedTime] = useState<{
    time?: Time;
    previousPlayerId?: string;
    /** After a reload: the local file the time belongs to, as titled in lastFileSource */
    fileTitle?: string;
    /** Once a link opened its source: that selection, and the name of the local file it links to */
    link?: { selection: number | undefined; fileName: string | undefined };
  }>(() =>
    targetUrlState ? { time: targetUrlState.time, fileTitle: lastFileToRestore()?.title } : {},
  );

  // Replacing a player changes the pipeline getter; it must not replay the source launch.
  const appliedLaunchURL = useRef<URL>(undefined);
  useEffect(() => {
    if (!launchedURL || appliedLaunchURL.current === launchedURL) {
      return;
    }
    appliedLaunchURL.current = launchedURL;
    const state = parseAppURLState(launchedURL);
    setUnappliedSourceArgs(
      state
        ? {
            ds: state.ds,
            dsParams: state.dsParams,
            urls: state.dsParamsArray?.urls,
            layoutUrl: state.layoutUrl,
            canSelect: launchGuards.current.get(launchedURL),
          }
        : undefined,
    );
    setUnappliedTime({
      time: state?.time,
      previousPlayerId: state?.ds ? getMessagePipeline().playerState.playerId : undefined,
    });
  }, [launchedURL, getMessagePipeline]);

  const selectEvent = useEvents(selectSelectEvent);

  /**
   * Saves and selects a layout opened from a link, replacing earlier copies with the same name so
   * reopening links doesn't pile up layouts. Anyone can make such a link, so the layout is marked
   * untrusted: its user scripts wait for the user's approval.
   */
  const installLayoutText = useCallback(
    async (text: string, filename: string, signal: AbortSignal) => {
      const layoutName = basename(filename, extname(filename));

      // Only earlier copies this installed (marked from a link, personal). Imported, shared or
      // other layouts that happen to share the name stay.
      const existingLayouts = await layoutManager.getLayouts();
      const matchingLayouts = existingLayouts.filter(
        (layout) =>
          layout.name === layoutName && layout.from === LAYOUT_FROM_LINK && !layoutIsShared(layout),
      );

      // Delegate JSON parsing, saving, and selection to parseAndInstallLayout
      const file = new File([text], filename, { type: "application/json" });
      const newLayout = await parseAndInstallLayout(file, "local", signal, {
        untrusted: true,
        from: LAYOUT_FROM_LINK,
      });

      // Only delete old layouts after successful save to avoid data loss
      if (newLayout) {
        for (const layout of matchingLayouts) {
          signal.throwIfAborted();
          await layoutManager.deleteLayout({ id: layout.id });
        }
      }
      return newLayout;
    },
    [layoutManager, parseAndInstallLayout],
  );

  /**
   * Whether the share link's layout got installed. Only the source the link opens waits for it,
   * once, so later launches show their own (e.g. a sample's) layout.
   */
  const sharedLayoutInstall = useRef<Promise<{ installed: boolean }>>(undefined);

  // A share link carries its layout in the fragment (see util/shareLink). Install it once, then
  // drop the fragment so a reload or a newly copied link doesn't reinstall a stale copy.
  useEffect(() => {
    const encoded = sharedLinkLayout;
    if (encoded == undefined) {
      return;
    }
    if (sharedLayoutFromHash(window.location.hash) != undefined) {
      const url = new URL(window.location.href);
      url.hash = "";
      window.history.replaceState(undefined, "", url.href);
    }

    layoutRequest.current?.abort();
    const controller = new AbortController();
    layoutRequest.current = controller;
    sharedLayoutInstall.current = (async () => {
      try {
        const text = await decodeSharedLayout(encoded);
        controller.signal.throwIfAborted();
        const layout = await installLayoutText(text, "Shared layout.json", controller.signal);
        return { installed: layout != undefined };
      } catch (error) {
        if (!controller.signal.aborted) {
          log.error("Could not open the layout from the link", error);
          showToast("Could not open the layout from the link", { variant: "error" });
        }
        return { installed: false };
      }
    })();
    // Only the link the app was opened with carries a layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Only the current launch may install a downloaded layout or replace saved copies. */
  const fetchLayoutFromUrl = useCallback(
    async (layoutUrl: string, { isFromAddress }: { isFromAddress: boolean }) => {
      if (layoutUrl === "") {
        return;
      }

      // Validate URL protocol - only http/https are allowed for security
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(layoutUrl);
      } catch {
        showToast("Invalid layout URL", { variant: "error" });
        return;
      }

      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        showToast("Layout URL must use http or https protocol", { variant: "error" });
        return;
      }

      // Use origin+pathname for logging/naming to avoid leaking credentials from query params
      const safeUrlLabel = `${parsedUrl.origin}${parsedUrl.pathname}`;

      layoutRequest.current?.abort();
      const controller = new AbortController();
      layoutRequest.current = controller;
      const { signal } = controller;
      try {
        const installed = isFromAddress && isPageReload() ? readInstalledLayoutLink() : undefined;
        if (
          installed?.url === layoutUrl &&
          (await layoutManager.getLayouts()).some((layout) => layout.id === installed.id)
        ) {
          signal.throwIfAborted();
          // Another tab may have changed the layout the app starts with
          setSelectedLayoutId(installed.id);
          dialogActions.dataSource.close();
          return;
        }
        if (isFromAddress) {
          // Until the download is installed, a reload has to try it again
          writeInstalledLayoutLink(undefined);
        }
        const response = await proxiedFetch(layoutUrl, { signal });
        signal.throwIfAborted();
        if (!response.ok) {
          log.error(`Failed to fetch layout: ${safeUrlLabel} (status ${response.status})`);
          showToast(`Failed to load layout (HTTP ${response.status})`, { variant: "error" });
          return;
        }

        // Derive filename from sanitized pathname (no credentials in name)
        const rawFilename = parsedUrl.pathname.split("/").pop();
        const filename =
          rawFilename != undefined && rawFilename !== "" ? rawFilename : "layout.json";
        const text = await response.text();
        signal.throwIfAborted();
        const layout = await installLayoutText(text, filename, signal);
        if (layout && isFromAddress) {
          writeInstalledLayoutLink({ url: layoutUrl, id: layout.id });
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        log.error(`Could not load layout from ${safeUrlLabel}`, error);
        showToast("Failed to load layout from URL", { variant: "error" });
      }
    },
    [dialogActions.dataSource, installLayoutText, layoutManager, setSelectedLayoutId],
  );

  // Load data source from URL.
  useEffect(() => {
    if (!unappliedSourceArgs) {
      return;
    }

    let shouldUpdate = false;

    // Apply any available data source args
    const { ds, dsParams, urls, layoutUrl, isFromAddress = false, canSelect } = unappliedSourceArgs;
    const applyLayout = () => {
      if (layoutUrl) {
        fetchLayoutFromUrl(layoutUrl, { isFromAddress }).catch((error: unknown) => {
          log.error("Failed to fetch layout from URL", error);
        });
      }
    };
    if (ds) {
      log.debug("Initialising source from url", unappliedSourceArgs);
      const open = ({ installed }: { installed: boolean }) => {
        // False once the launch is moot (e.g. the user opened another source): nothing applies.
        if (canSelect?.() === false) {
          return;
        }
        const opening = selectSource(ds, {
          type: "connection",
          params: dsParams,
          ...(urls != undefined && { urls }),
          // The link's layout is what the sender wants shown, not the sample's own.
          ...((installed || layoutUrl) && { keepLayout: true }),
        });
        const link = {
          selection: getSelectionCount?.(),
          fileName: isLocalFileSource(ds, availableSources) ? dsParams?.name : undefined,
        };
        setUnappliedTime((prev) => (prev.time != undefined ? { ...prev, link } : prev));
        void opening.then((opened) => {
          // The link skipped the Open screen; if its source fails to open, go there after all.
          if (!opened && lastPresence.current === PlayerPresence.NOT_PRESENT) {
            dialogActions.dataSource.open("start");
          }
        });
        selectEvent(dsParams?.eventId);
        // A guarded launch's layout comes only with its source.
        if (canSelect) {
          applyLayout();
        }
      };
      const layoutInstall = sharedLayoutInstall.current;
      sharedLayoutInstall.current = undefined;
      if (layoutInstall) {
        void layoutInstall.then(open);
      } else {
        open({ installed: false });
      }
      shouldUpdate = true;
    }
    // Apply any available layout URL
    if (layoutUrl) {
      if (!ds || !canSelect) {
        applyLayout();
      }
      shouldUpdate = true;
    }
    if (shouldUpdate) {
      setUnappliedSourceArgs({ ds: undefined, dsParams: undefined, layoutUrl: undefined });
    }
  }, [
    fetchLayoutFromUrl,
    selectEvent,
    selectSource,
    getSelectionCount,
    availableSources,
    unappliedSourceArgs,
    setUnappliedSourceArgs,
    dialogActions.dataSource,
  ]);

  useSaveSessionBeforeReload();
  // An update reload resumes playback once it is back at the URL time, but only of the recording
  // that was playing: if that one fails to reopen, the next one the user opens must not start
  const [resumeSource, setResumeSource] = useState(takeResumePlayback);

  // Seek to time in URL.
  useEffect(() => {
    if (unappliedTime.time == undefined || !seek) {
      return;
    }

    // Wait until player is ready before we try to seek.
    if (
      playerPresence !== PlayerPresence.PRESENT ||
      (unappliedTime.previousPlayerId != undefined && unappliedTime.previousPlayerId === playerId)
    ) {
      return;
    }

    const { link } = unappliedTime;
    // The link's source failed or was replaced by another one, maybe the file it asked to pick
    const isLinkReplaced = link != undefined && link.selection !== getSelectionCount?.();
    const fileTitle = isLinkReplaced ? link.fileName : unappliedTime.fileTitle;
    if (isLinkReplaced || fileTitle != undefined) {
      const names = (selectedRecordings ?? []).map(recordingName);
      if (
        fileTitle == undefined ||
        (fileTitle !== recentFileTitle(names) &&
          fileTitle !== recentFileTitle(names, selectedCompare))
      ) {
        // The user opened something else instead: it starts like any other recording
        setUnappliedTime({});
        return;
      }
    }

    log.debug(`Seeking to url time:`, unappliedTime.time);
    seek(unappliedTime.time);
    setUnappliedTime({ time: undefined });
    if (resumeSource != undefined) {
      setResumeSource(undefined);
      if (playerSourceKey(getMessagePipeline().playerState) === resumeSource) {
        play?.();
      }
    }
  }, [
    getMessagePipeline,
    getSelectionCount,
    play,
    playerId,
    playerPresence,
    resumeSource,
    seek,
    selectedCompare,
    selectedRecordings,
    unappliedTime,
  ]);

  useSeekTimeFromCLI();

  const appBar = useMemo(() => <AppBarComponent />, [AppBarComponent]);

  useBroadcast({
    play,
    pause,
    seek,
    playUntil,
  });

  return (
    <PanelStateContextProvider>
      {/* First child: its Back entry must sit under those of pages opened in the workspace */}
      <BackToOpenScreen workspaceShown={!dataSourceDialog.open} />
      <DocumentDropListener onDrop={dropHandler} allowedExtensions={allowedDropExtensions} />
      <SyncAdapters />
      <KeyListener global keyDownHandlers={keyDownHandlers} />
      <LayoutShortcutListener />
      <CommandPaletteHost />
      <KeyboardShortcuts />
      <PanelGuide />
      <LiveRecordingsDialog />
      {comparing && (
        <Suspense fallback={undefined}>
          <CompareDialog />
        </Suspense>
      )}
      <div
        className={classes.container}
        ref={containerRef}
        tabIndex={0}
        {...{ [COMPACT_PANELS_ATTRIBUTE]: compactPanels ? "" : undefined }}
      >
        {appBar}
        <Sidebars
          hasGutter
          leftItems={leftSidebarItems}
          // The start page has no panels to set up: only the right sidebar (the agent) shows.
          selectedLeftKey={leftSidebarOpen && !dataSourceDialog.open ? leftSidebarItem : undefined}
          onSelectLeftKey={sidebarActions.left.selectItem}
          leftSidebarSize={leftSidebarSize}
          setLeftSidebarSize={sidebarActions.left.setSize}
          rightItems={rightSidebarItems}
          selectedRightKey={rightSidebarOpen ? rightSidebarItem : undefined}
          onSelectRightKey={sidebarActions.right.selectItem}
          rightSidebarSize={rightSidebarSize}
          setRightSidebarSize={sidebarActions.right.setSize}
        >
          {/* To ensure no stale player state remains, we unmount all panels when players change */}
          {/* capturePanel.ts finds the layout area by this test id to lay out a clip's stage. */}
          <div ref={setLayoutArea} className={classes.layoutArea}>
            {/* The Open screen is its own step: without a source no workspace waits behind it. */}
            {(!dataSourceDialog.open || playerPresence !== PlayerPresence.NOT_PRESENT) && (
              <Stack key={playerId} data-testid="workspace-panels">
                {isLayoutPending ? (
                  <PanelPlayerState />
                ) : narrow && !panelWindowOpen ? (
                  <SinglePanelLayout barContainer={panelBar} />
                ) : (
                  <PanelLayout />
                )}
              </Stack>
            )}
            {/* Over the layout, remounted with its panels for the same reason */}
            <OneOffPanelHost key={`one-off:${playerId}`} />
            {dataSourceDialog.open && layoutArea && (
              <DataSourceDialog startRef={startRef} container={layoutArea} />
            )}
          </div>
        </Sidebars>
        {play && pause && seek && <GoToHost play={playUntil} pause={pause} seek={seek} />}
        {/* A narrow window's panel tabs: below the sidebars, which cover the panels only, so another
            panel is one tap away. The Open screen has no panels to switch. */}
        <div ref={setPanelBar} className={classes.panelBar} hidden={dataSourceDialog.open} />
        {play && pause && seek && (
          <div style={{ flexShrink: 0 }} data-testid="playback-controls">
            <PlaybackControls
              play={play}
              pause={pause}
              seek={seek}
              playUntil={playUntil}
              isPlaying={isPlaying}
              getTimeInfo={getTimeInfo}
            />
          </div>
        )}
      </div>
      <WorkspaceDialogs />
      <ClipPanels />
      {recordingVideo && (
        <Suspense fallback={undefined}>
          <RecordVideoDialog />
        </Suspense>
      )}
      <Suspense fallback={undefined}>
        <LazyWebMcp />
      </Suspense>
    </PanelStateContextProvider>
  );
}

export default function Workspace(props: WorkspaceProps): React.JSX.Element {
  const isPlayerPresent = useMessagePipeline(selectPlayerIsPresent);

  // `?catalog=<url>` opens on that catalog's recordings.
  const [catalogUrl] = useState(() =>
    typeof window === "undefined"
      ? undefined
      : (new URL(window.location.href).searchParams.get("catalog") ?? undefined),
  );
  // A link that opens a source goes straight to the workspace; everything else starts on the
  // Open screen. (The old "don't show on startup" setting is ignored.)
  const [opensSource] = useState(() => {
    const deepLink = props.deepLinks?.[0];
    try {
      return deepLink != undefined && deepLinkUrlState(deepLink)?.ds != undefined;
    } catch {
      return false;
    }
  });
  const initialItem: undefined | DataSourceDialogItem =
    isPlayerPresent || opensSource ? undefined : catalogUrl != undefined ? "demo" : "start";

  const initialState: Pick<WorkspaceContextStore, "dialogs"> = {
    dialogs: {
      dataSource: {
        activeDataSource: undefined,
        open: initialItem != undefined,
        item: initialItem,
        catalogUrl,
      },
      preferences: {
        initialTab: undefined,
        open: false,
      },
    },
  };

  return (
    <WorkspaceContextProvider
      initialState={initialState}
      disablePersistence={props.disablePersistence}
    >
      <MonitorSetupProvider>
        <WorkspaceContent {...props} />
      </MonitorSetupProvider>
    </WorkspaceContextProvider>
  );
}
