// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";
import { IconButton, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { ContributeCommandsContext } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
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
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { UserScriptStateProvider } from "@digitalis/suite-base/context/UserScriptStateContext";
import {
  WorkspaceStoreSelectors,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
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
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";
import { CloseIcon } from "@digitalis/theme/src/icons";

const useStyles = makeStyles()((theme) => ({
  root: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    overflow: "hidden",
    // Focusable, so a click anywhere in it lets its playback shortcuts work.
    outline: "none",
    containerType: "inline-size",
  },
  main: {
    display: "flex",
    flex: "auto",
    minHeight: 0,
    // Too narrow for settings beside the panel: the panel on top, the settings below. The embed's
    // own width, not the window's: 560px is the 280px settings plus a panel as wide as them, so a
    // guide demo in a 600-870px window stacks too rather than squeeze the panel.
    "@container (max-width: 559.95px)": { flexDirection: "column" },
  },
  settings: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    overflow: "auto",
    width: "var(--settings-width)",
    borderRight: `1px solid ${theme.palette.divider}`,
    "@container (max-width: 559.95px)": {
      order: 1,
      width: "auto",
      maxHeight: "50%",
      borderRight: "none",
      borderTop: `1px solid ${theme.palette.divider}`,
    },
  },
  settingsHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: theme.spacing(1.5),
    minHeight: 30,
  },
  layout: {
    position: "relative",
    flex: "auto",
    minWidth: 0,
    minHeight: 0,
  },
}));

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
  const { classes } = useStyles();
  const { t } = useTranslation("panelSettings");
  const settingsOpen = useWorkspaceStore(WorkspaceStoreSelectors.selectPanelSettingsOpen);
  const { sidebarActions } = useWorkspaceActions();
  const play = useMessagePipeline((ctx) => ctx.startPlayback);
  const pause = useMessagePipeline((ctx) => ctx.pausePlayback);
  const seek = useMessagePipeline((ctx) => ctx.seekPlayback);
  const playUntil = useMessagePipeline((ctx) => ctx.playUntil);
  const isPlaying = useMessagePipeline((ctx) => ctx.playerState.activeData?.isPlaying === true);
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
          <PanelLayout />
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
  /** The starting layout; key the embed to start over with another. */
  layout: EmbeddedLayout;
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
  const [initialLayout] = useState(() => toLayoutData(layout));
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
            <MockCurrentLayoutProvider initialState={initialLayout}>
              <PanelStateContextProvider>
                <AlertsContextProvider>
                  <EventsProvider>
                    <ExtensionCatalogProvider loaders={[]}>
                      <PanelCatalogProvider>
                        <MessagePipelineProvider player={player}>
                          <TrimStoreContext.Provider value={trimStore}>
                            <ContributeCommandsContext.Provider value={false}>
                              <Content
                                settingsWidth={settingsWidth}
                                startTime={startTime}
                                keyboardScope={keyboardScope}
                              />
                              {children}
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
