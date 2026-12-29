// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ContributeCommandsContext } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { CompareProvider } from "@digitalis/suite-base/components/Compare/CompareContext";
import {
  TrimStoreContext,
  createTrimStore,
} from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import {
  MessagePipelineProvider,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import PanelLayout from "@digitalis/suite-base/components/PanelLayout";
import PanelSettings from "@digitalis/suite-base/components/PanelSettings";
import PlaybackControls from "@digitalis/suite-base/components/PlaybackControls";
import { PanelPlayerState } from "@digitalis/suite-base/components/PlayerStatus/PanelPlayerState";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { UserScriptStateProvider } from "@digitalis/suite-base/context/UserScriptStateContext";
import {
  WorkspaceStoreSelectors,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useAutomaticLayout } from "@digitalis/suite-base/hooks/useAutomaticLayout";
import { PlayerPresence, type Player } from "@digitalis/suite-base/players/types";
import AlertsContextProvider from "@digitalis/suite-base/providers/AlertsContextProvider";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import ExtensionCatalogProvider from "@digitalis/suite-base/providers/ExtensionCatalogProvider/ExtensionCatalogProvider";
import PanelCatalogProvider from "@digitalis/suite-base/providers/PanelCatalogProvider";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import WorkspaceContextProvider, {
  makeWorkspaceContextInitialState,
} from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import { IconButton, Typography } from "@digitalis/suite-base/ui";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./EmbeddedWorkspace.module.css";

export type EmbeddedLayout = Pick<LayoutData, "configById" | "layout"> &
  Partial<Pick<LayoutData, "globalVariables" | "userNodes" | "playbackConfig">>;

function toLayoutData(layout: EmbeddedLayout): Partial<LayoutData> {
  return { ...layout, globalVariables: layout.globalVariables ?? {} };
}

/** Seeks once the player is ready, so the embed opens at `time` rather than the start. */
function useSeekOnReady(time: Time | undefined): void {
  const presence = useMessagePipeline((ctx) => ctx.playerState.presence);
  const seek = useMessagePipeline((ctx) => ctx.seekPlayback);
  const done = useRef(false);
  useEffect(() => {
    if (time && !done.current && presence === PlayerPresence.PRESENT && seek) {
      done.current = true;
      seek(time);
    }
  }, [presence, seek, time]);
}

function Content(props: {
  settingsWidth: number;
  startTime: Time | undefined;
  keyboardScope: "page" | "workspace";
}): React.JSX.Element {
  useSeekOnReady(props.startTime);
  const isLayoutPending = useAutomaticLayout();
  const { t } = useTranslation("panelSettings");
  const settingsOpen = useWorkspaceStore(WorkspaceStoreSelectors.selectPanelSettingsOpen);
  const { sidebarActions } = useWorkspaceActions();
  const play = useMessagePipeline((ctx) => ctx.startPlayback);
  const pause = useMessagePipeline((ctx) => ctx.pausePlayback);
  const seek = useMessagePipeline((ctx) => ctx.seekPlayback);
  const playUntil = useMessagePipeline((ctx) => ctx.playUntil);
  const isPlaying = useMessagePipeline((ctx) => ctx.playerState.activeData?.isPlaying === true);
  // A new session (e.g. a live connection that opened) drops what the panels subscribed to: remount
  // them, as the app's workspace does
  const playerId = useMessagePipeline((ctx) => ctx.playerState.playerId);
  const getMessagePipeline = useMessagePipelineGetter();
  const getTimeInfo = useCallback(
    () => getMessagePipeline().playerState.activeData ?? {},
    [getMessagePipeline],
  );
  return (
    <div className={classes.root} tabIndex={-1}>
      <div className={classes.main}>
        {settingsOpen && (
          // The divider marks where the settings end and the panels begin.
          <div
            className={classes.settings}
            style={{ "--settings-width": `${props.settingsWidth}px` } as React.CSSProperties}
          >
            <div className={classes.settingsHeader}>
              <Typography variant="subtitle2">{t("panelSettings")}</Typography>
              <IconButton
                size="small"
                aria-label={t("closeSettings")}
                onClick={() => {
                  sidebarActions.left.setOpen(false);
                }}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </div>
            <PanelSettings disableToolbar />
          </div>
        )}
        <div className={classes.layout}>
          {isLayoutPending ? <PanelPlayerState /> : <PanelLayout key={playerId} />}
        </div>
      </div>
      {play && pause && seek && (
        // A direct child, so with a workspace scope its shortcuts listen on the whole workspace.
        <PlaybackControls
          play={play}
          pause={pause}
          seek={seek}
          playUntil={playUntil}
          isPlaying={isPlaying}
          getTimeInfo={getTimeInfo}
          keyboardScope={props.keyboardScope === "page" ? "page" : "parent"}
        />
      )}
    </div>
  );
}

export type EmbeddedWorkspaceProps = {
  /** Called once per mount; the embed closes the player when it unmounts. */
  createPlayer: () => Player | Promise<Player | undefined>;
  /**
   * The starting layout; key the embed to start over with another. Undefined for panels that fit
   * the data source.
   */
  layout: EmbeddedLayout | undefined;
  /** Whether the panel settings start open. */
  settingsOpen?: boolean;
  settingsWidth?: number;
  /** Where playback starts; the recording's start when unset. */
  startTime?: Time;
  /**
   * Where the playback shortcuts listen: only inside the workspace (default), since it may share
   * the page with the app's own playback bar, or the whole page when it is the page (/embed).
   */
  keyboardScope?: "page" | "workspace";
  /** Rendered inside the workspace, for code that drives it (e.g. the /embed page's commands). */
  children?: React.ReactNode;
};

/**
 * A small workspace of its own: the real panel layout, panel settings and playback bar, on its own
 * player and an in-memory layout, so nothing touches the user's layout, sidebars or settings.
 */
export default function EmbeddedWorkspace(props: EmbeddedWorkspaceProps): React.JSX.Element {
  const {
    createPlayer,
    layout,
    settingsOpen = true,
    settingsWidth = 280,
    startTime,
    keyboardScope = "workspace",
    children,
  } = props;
  const [player, setPlayer] = useState<Player>();
  const createPlayerRef = useRef(createPlayer);
  useEffect(() => {
    let mounted = true;
    void Promise.resolve(createPlayerRef.current()).then((created) => {
      if (mounted) {
        setPlayer(created);
      } else {
        created?.close();
      }
    });
    return () => {
      mounted = false;
    };
  }, []);
  const [initialLayout] = useState(() => (layout ? toLayoutData(layout) : {}));
  const [trimStore] = useState(createTrimStore);
  // In memory only: an embed never changes the user's stored app settings, but its own controls
  // (e.g. the timeline preview menu) must still see each other's changes.
  const [appConfiguration] = useState(() => makeMockAppConfiguration());
  const [workspaceState] = useState(() => {
    const initial = makeWorkspaceContextInitialState();
    return {
      sidebars: {
        ...initial.sidebars,
        left: { item: "panel-settings" as const, open: settingsOpen, size: undefined },
      },
    };
  });

  return (
    <WorkspaceContextProvider initialState={workspaceState} disablePersistenceForStorybook>
      <AppConfigurationContext.Provider value={appConfiguration}>
        <UserScriptStateProvider>
          <TimelineInteractionStateProvider>
            <MockCurrentLayoutProvider
              initialState={initialLayout}
              isAutomatic={layout == undefined}
            >
              <PanelStateContextProvider>
                <AlertsContextProvider>
                  <EventsProvider>
                    <ExtensionCatalogProvider loaders={[]}>
                      <PanelCatalogProvider>
                        <MessagePipelineProvider player={player}>
                          <TrimStoreContext.Provider value={trimStore}>
                            <ContributeCommandsContext.Provider value={false}>
                              <CompareProvider>
                                <Content
                                  settingsWidth={settingsWidth}
                                  startTime={startTime}
                                  keyboardScope={keyboardScope}
                                />
                                {children}
                              </CompareProvider>
                            </ContributeCommandsContext.Provider>
                          </TrimStoreContext.Provider>
                        </MessagePipelineProvider>
                      </PanelCatalogProvider>
                    </ExtensionCatalogProvider>
                  </EventsProvider>
                </AlertsContextProvider>
              </PanelStateContextProvider>
            </MockCurrentLayoutProvider>
          </TimelineInteractionStateProvider>
        </UserScriptStateProvider>
      </AppConfigurationContext.Provider>
    </WorkspaceContextProvider>
  );
}
