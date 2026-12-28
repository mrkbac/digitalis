// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import React, { MouseEvent, useCallback } from "react";
import { useTranslation } from "react-i18next";

import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import Stack from "@digitalis/suite-base/components/Stack";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import classes from "@digitalis/suite-base/panels/StateTransitions/PathLegend.module.css";
import { STATE_TRANSITIONS_BUTTONS } from "@digitalis/suite-base/panels/StateTransitions/buttons";
import { DEFAULT_STATE_TRANSITION_PATH } from "@digitalis/suite-base/panels/StateTransitions/constants";
import {
  PX_PER_Y_UNIT,
  Y_AXIS_MAX,
} from "@digitalis/suite-base/panels/StateTransitions/hooks/constants";
import {
  laneTextColor,
  stateTransitionPathDisplayName,
  withoutPlaybackBar,
} from "@digitalis/suite-base/panels/StateTransitions/shared";
import {
  PathLegendProps,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";
import { useSeriesDrag } from "@digitalis/suite-base/panels/shared/useSeriesDrag";
import { Button, ButtonGroup } from "@digitalis/suite-base/ui";
import { useTheme, iconSize } from "@digitalis/theme";
import { AddIcon } from "@digitalis/theme/src/icons";

/** The series label; dragging it copies the series onto another panel. */
function SeriesButton({
  index,
  path,
  onClick,
  children,
}: React.PropsWithChildren<{
  index: number;
  path: StateTransitionPath | undefined;
  onClick: (index: number) => void;
}>): React.JSX.Element {
  const { t } = useTranslation("stateTransitions");
  const { dragRef, isDragging } = useSeriesDrag(path?.value);
  return (
    <Button
      // Firefox can't drag <button> elements.
      component="div"
      ref={dragRef}
      title={dragRef ? t("dragSeriesHint") : undefined}
      className={cx(isDragging && classes.dragging)}
      data-testid={`edit-topic-button-${index}`}
      startIcon={path == undefined && <AddIcon style={{ fontSize: iconSize.base }} />}
      onClick={() => {
        onClick(index);
      }}
    >
      {children}
    </Button>
  );
}

export const PathLegend = React.memo(function PathLegend(props: PathLegendProps) {
  const { t } = useTranslation("stateTransitions");
  const { paths, rows, setFocusedPath, saveConfig } = props;
  const { setSelectedPanelIds } = useSelectedPanels();
  const { id: panelId, updatePanelConfigs } = usePanelContext();
  // A phone's playback bar doesn't show it
  const narrow = useNarrowWindow();
  const { openPanelSettings } = useWorkspaceActions();
  const theme = useTheme();
  const deleteTitle = usePanelButtonTitle(STATE_TRANSITIONS_BUTTONS.deleteSeries);
  const playbackBarTitle = usePanelButtonTitle(STATE_TRANSITIONS_BUTTONS.playbackBar);
  const PlaybackBarIcon = STATE_TRANSITIONS_BUTTONS.playbackBar.icon;
  const DeleteIcon = STATE_TRANSITIONS_BUTTONS.deleteSeries.icon;

  const handleDeletePath = useCallback(
    (event: MouseEvent<HTMLButtonElement>, index: number) => {
      // Deleting a path is a "quick action" and we want to avoid opening the settings sidebar
      // so whatever sidebar the user is already viewing says active.
      //
      // This prevents the click event from going up to the entire row and showing the sidebar.
      event.stopPropagation();

      const newPaths = paths.slice();
      if (newPaths.length > 0) {
        newPaths.splice(index, 1);
      }
      saveConfig({ paths: newPaths });
    },
    [paths, saveConfig],
  );

  const handleEditTopic = useCallback(
    (index: number) => {
      setSelectedPanelIds([panelId]);
      openPanelSettings();
      setFocusedPath(["paths", String(index)]);
    },
    [openPanelSettings, panelId, setFocusedPath, setSelectedPanelIds],
  );

  return (
    <Stack className={classes.chartOverlay}>
      {(paths.length === 0 ? [DEFAULT_STATE_TRANSITION_PATH] : paths).map(
        (path: StateTransitionPath, index: number) => (
          <div
            data-testid={`row-${index}`}
            className={classes.row}
            key={index}
            style={{ height: (rows[index]?.span ?? 0) * PX_PER_Y_UNIT }}
          >
            {rows[index]?.lanes?.map((lane) => (
              <span
                key={lane.label}
                className={classes.laneLabel}
                style={{
                  top: (rows[index]!.top + Y_AXIS_MAX - lane.y) * PX_PER_Y_UNIT,
                  color: laneTextColor(lane.color, theme.palette.mode),
                }}
              >
                {lane.label}
              </span>
            ))}
            <ButtonGroup
              size="small"
              color="inherit"
              variant="text"
              className={classes.buttonGroup}
            >
              <SeriesButton
                index={index}
                path={paths.length === 0 ? undefined : path}
                onClick={handleEditTopic}
              >
                {paths.length === 0
                  ? t("addSeriesButton")
                  : stateTransitionPathDisplayName(path, index)}
              </SeriesButton>
              {!narrow && paths.length > 0 && (path.arrayExpansion ?? "none") === "none" && (
                <Button
                  data-testid={`playback-bar-button-${index}`}
                  title={playbackBarTitle}
                  aria-label={playbackBarTitle}
                  aria-pressed={path.onPlaybackBar === true}
                  className={classes.dismissIcon}
                  size="small"
                  onClick={() => {
                    const isPinned = path.onPlaybackBar !== true;
                    // Also when unpinning: a split panel has a copy of the pin
                    updatePanelConfigs("StateTransitions", withoutPlaybackBar);
                    saveConfig({
                      paths: paths.map((other, otherIndex) => ({
                        ...other,
                        onPlaybackBar: isPinned && otherIndex === index ? true : undefined,
                      })),
                    });
                  }}
                >
                  <PlaybackBarIcon
                    color={path.onPlaybackBar === true ? "primary" : "inherit"}
                    style={{ fontSize: iconSize.small }}
                  />
                </Button>
              )}
              {paths.length > 0 && (
                <Button
                  data-testid={`delete-topic-button-${index}`}
                  title={deleteTitle}
                  aria-label={deleteTitle}
                  className={classes.dismissIcon}
                  size="small"
                  onClick={(event) => {
                    handleDeletePath(event, index);
                  }}
                >
                  <DeleteIcon style={{ fontSize: iconSize.small }} />
                </Button>
              )}
            </ButtonGroup>
          </div>
        ),
      )}
    </Stack>
  );
});
