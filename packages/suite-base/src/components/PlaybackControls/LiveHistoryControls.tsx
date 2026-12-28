// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";
import CheckIcon from "@mui/icons-material/Check";
import FiberManualRecordIcon from "@mui/icons-material/FiberManualRecord";
import HistoryIcon from "@mui/icons-material/History";
import { Button, ListItemIcon, ListItemText, MenuItem } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";
import { useStore } from "zustand";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import HoverableIconButton from "@digitalis/suite-base/components/HoverableIconButton";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import {
  formatLiveHistoryWindow,
  LIVE_HISTORY_WINDOW_OPTIONS_SEC,
  liveHistorySettings,
} from "@digitalis/suite-base/players/liveHistory/liveHistorySettings";
import { Player } from "@digitalis/suite-base/players/types";

const useStyles = makeStyles()((theme) => ({
  liveButton: {
    minWidth: 0,
    // A narrow bar squeezes the time instead: squeezed, the dot ran over the label
    flexShrink: 0,
    whiteSpace: "nowrap",
    paddingTop: 0,
    paddingBottom: 0,
    "&.Mui-disabled": { color: theme.palette.error.main },
  },
  dotOnly: {
    "& .MuiButton-startIcon": { margin: 0 },
  },
}));

/** Live = playing at the newest received data. */
const selectIsLive = ({ playerState }: MessagePipelineContext) => {
  const data = playerState.activeData;
  return data != undefined && data.isPlaying && compare(data.currentTime, data.endTime) >= 0;
};

/**
 * Live button and history length for live sources with a rolling history: shows whether panels
 * show the newest data, and jumps back to it.
 */
export function LiveHistoryControls({
  play,
  seek,
}: Readonly<{
  play: NonNullable<Player["startPlayback"]>;
  seek: NonNullable<Player["seekPlayback"]>;
}>): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("commandPalette");
  // A phone's bar needs the room for the time: the red dot alone says live
  const narrow = useNarrowWindow();
  const isLive = useMessagePipeline(selectIsLive);
  const getPipeline = useMessagePipelineGetter();
  const windowSec = useStore(liveHistorySettings, (state) => state.windowSec);
  const setWindowSec = useStore(liveHistorySettings, (state) => state.setWindowSec);
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();

  const goLive = () => {
    const endTime = getPipeline().playerState.activeData?.endTime;
    if (endTime) {
      seek(endTime);
    }
    play();
  };

  useContributeCommands(() => [
    ...(isLive
      ? []
      : [
          {
            id: "playback.live",
            title: t("goLive"),
            group: t("groupPlayback"),
            keywords: ["newest", "latest", "now"],
            run: goLive,
          },
        ]),
    {
      id: "playback.live-history",
      title: t("liveHistoryLength"),
      group: t("groupPlayback"),
      detail: formatLiveHistoryWindow(windowSec),
      keywords: ["memory", "buffer"],
      children: () =>
        LIVE_HISTORY_WINDOW_OPTIONS_SEC.map((sec) => ({
          id: `playback.live-history.${sec}`,
          title: formatLiveHistoryWindow(sec),
          run: () => {
            setWindowSec(sec);
          },
        })),
    },
  ]);

  return (
    <>
      <Button
        size="small"
        variant={isLive ? "text" : "outlined"}
        color={isLive ? "error" : "inherit"}
        startIcon={<FiberManualRecordIcon fontSize="small" />}
        onClick={goLive}
        disabled={isLive}
        title={isLive ? "Showing live data" : "Jump to the newest data and follow it"}
        data-testid="live-button"
        aria-label="Live"
        className={cx(classes.liveButton, { [classes.dotOnly]: narrow })}
      >
        {!narrow && "Live"}
      </Button>
      <HoverableIconButton
        size="small"
        title={`History kept in memory: ${formatLiveHistoryWindow(windowSec)}`}
        icon={<HistoryIcon fontSize="small" />}
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
        data-testid="live-history-window"
      />
      <Menu
        anchorEl={anchorEl}
        open={anchorEl != undefined}
        onClose={() => {
          setAnchorEl(undefined);
        }}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        transformOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <MenuItem disabled dense>
          <ListItemText inset>Keep in memory</ListItemText>
        </MenuItem>
        {LIVE_HISTORY_WINDOW_OPTIONS_SEC.map((sec) => (
          <MenuItem
            key={sec}
            dense
            selected={sec === windowSec}
            onClick={() => {
              setWindowSec(sec);
              setAnchorEl(undefined);
            }}
          >
            {sec === windowSec && (
              <ListItemIcon>
                <CheckIcon fontSize="small" />
              </ListItemIcon>
            )}
            <ListItemText inset={sec !== windowSec}>{formatLiveHistoryWindow(sec)}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
