// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import CloseIcon from "@mui/icons-material/Close";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { ButtonBase, IconButton, MenuItem, Tooltip } from "@mui/material";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import LichtblickLogoText from "@digitalis/suite-base/components/LichtblickLogoText";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerName,
  selectPlayerPresence,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { openOneOffPanel } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { PlayerStatusPill } from "@digitalis/suite-base/components/PlayerStatus/PlayerStatusPill";
import { selectIsLive } from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import Stack from "@digitalis/suite-base/components/Stack";
import TextMiddleTruncate from "@digitalis/suite-base/components/TextMiddleTruncate";
import WssErrorModal from "@digitalis/suite-base/components/WssErrorModal";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { useShareLink } from "@digitalis/suite-base/hooks/useShareLink";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { recordingName } from "@digitalis/suite-base/util/compareSides";

import { EndTimestamp } from "./EndTimestamp";

const useStyles = makeStyles()((theme) => ({
  sourceName: {
    font: "inherit",
    fontSize: theme.typography.body2.fontSize,
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    // No vertical padding: the app bar centers this, and padding would make it taller than the bar
    padding: theme.spacing(0, 0.75, 0, 1.5),
    whiteSpace: "nowrap",
    minWidth: 0,
    // What a finger hits is larger than what is drawn
    "@media (pointer: coarse)": {
      ".MuiIconButton-root::after": { content: '""', position: "absolute", inset: -8 },
    },
  },
  logo: {
    display: "block",
    width: 112,
    height: 28,
  },
  textTruncate: {
    font: "inherit",
    maxWidth: "30vw",
    overflow: "hidden",
    borderRadius: theme.shape.borderRadius,
    padding: theme.spacing(0.25, 0.5),
    "&:hover, &.Mui-focusVisible": {
      backgroundColor: theme.palette.action.hover,
    },
  },
}));

const selectPlayerAlerts = (ctx: MessagePipelineContext) => ctx.playerState.alerts;
const selectUrlParameters = (ctx: MessagePipelineContext) => ctx.playerState.urlState?.parameters;

/** Remote files of the source (`url` or `urls` param), which the browser can download directly. */
function remoteFileUrls(
  parameters: Readonly<Record<string, string | readonly string[]>> | undefined,
) {
  return [parameters?.url ?? [], parameters?.urls ?? []]
    .flat()
    .filter((url) => /^https?:\/\//.test(url));
}

export function DataSource(): React.JSX.Element {
  const { t } = useTranslation("appBar");
  const { t: tCommands } = useTranslation("commandPalette");
  const { classes } = useStyles();

  const playerName = useMessagePipeline(selectPlayerName);
  const playerPresence = useMessagePipeline(selectPlayerPresence);
  const playerAlerts = useMessagePipeline(selectPlayerAlerts) ?? [];
  const isLiveConnection = useMessagePipeline(selectIsLive);
  const narrow = useNarrowWindow();

  const urlParameters = useMessagePipeline(selectUrlParameters);
  const { availability: shareAvailability, copyLink } = useShareLink();
  const { closeSource } = usePlayerSelection();
  const anchorRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => {
    setMenuOpen(false);
  };
  // The source info panel, one-off: not added to the layout
  const openInfo = () => {
    close();
    openOneOffPanel("SourceInfo", anchorRef.current ?? undefined);
  };
  const downloadUrls = remoteFileUrls(urlParameters);

  useContributeCommands(() =>
    playerPresence === PlayerPresence.NOT_PRESENT
      ? []
      : [
          {
            id: "source.info",
            title: t("viewDataSourceInfo"),
            group: tCommands("groupSource"),
            keywords: ["recording", "topics", "statistics"],
            run: openInfo,
          },
          ...downloadUrls.map((url) => ({
            id: `source.download.${url}`,
            title: t("downloadFile", { name: recordingName(url) }),
            group: tCommands("groupSource"),
            run: () => {
              Object.assign(document.createElement("a"), {
                href: url,
                target: "_blank",
                rel: "noreferrer",
                download: "",
              }).click();
            },
          })),
          {
            id: "source.close",
            title: isLiveConnection ? t("disconnect") : t("closeDataSource"),
            group: tCommands("groupSource"),
            keywords: ["recording", "file"],
            run: closeSource,
          },
        ],
  );

  const initializing = playerPresence === PlayerPresence.INITIALIZING;

  const playerDisplayName = initializing && playerName == undefined ? "Initializing…" : playerName;

  if (playerPresence === PlayerPresence.NOT_PRESENT) {
    return <LichtblickLogoText titleAccess={t("noDataSource")} className={classes.logo} />;
  }

  return (
    <>
      <WssErrorModal playerAlerts={playerAlerts} />
      <Stack direction="row" alignItems="center">
        <div className={classes.sourceName} ref={anchorRef}>
          <Tooltip title={t("viewDataSourceInfo")}>
            <ButtonBase
              className={classes.textTruncate}
              aria-label={`${t("viewDataSourceInfo")}: ${playerDisplayName ?? t("unknown")}`}
              aria-haspopup="dialog"
              onClick={openInfo}
            >
              <TextMiddleTruncate text={playerDisplayName ?? `<${t("unknown")}>`} />
            </ButtonBase>
          </Tooltip>
          {/* A phone shows the time in the playback bar, and needs the room for the name */}
          {isLiveConnection && !narrow && (
            <>
              <span>/</span>
              <EndTimestamp />
            </>
          )}
          <IconButton
            color="inherit"
            size="small"
            aria-label={t("dataSourceActions")}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true);
            }}
          >
            <ExpandMoreIcon style={{ fontSize: 16 }} />
          </IconButton>
        </div>
        <Menu
          open={menuOpen}
          anchorEl={anchorRef.current}
          onClose={close}
          anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
          transformOrigin={{ vertical: "top", horizontal: "right" }}
        >
          {shareAvailability === "link" && (
            <MenuItem
              onClick={() => {
                close();
                void copyLink();
              }}
            >
              {t("copyLink")}
            </MenuItem>
          )}
          {downloadUrls.map((url) => (
            <MenuItem
              key={url}
              component="a"
              href={url}
              target="_blank"
              rel="noreferrer"
              download
              onClick={close}
            >
              {downloadUrls.length === 1
                ? t("download")
                : t("downloadFile", { name: recordingName(url) })}
            </MenuItem>
          ))}
          <MenuItem onClick={openInfo}>{t("viewDataSourceInfo")}</MenuItem>
        </Menu>
        <PlayerStatusPill />
        <Tooltip title={isLiveConnection ? t("disconnect") : t("closeDataSource")}>
          <IconButton
            color="inherit"
            size="small"
            aria-label={isLiveConnection ? t("disconnect") : t("closeDataSource")}
            onClick={closeSource}
          >
            <CloseIcon style={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Stack>
    </>
  );
}
