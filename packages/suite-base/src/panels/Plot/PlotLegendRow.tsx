// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { toSec } from "@foxglove/rostime";
import cx from "clsx";
import { MouseEventHandler } from "react";
import { useTranslation } from "react-i18next";

import { Immutable } from "@digitalis/suite";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useSeriesDrag } from "@digitalis/suite-base/panels/shared/useSeriesDrag";
import { ButtonBase, Checkbox, Tooltip, Typography } from "@digitalis/suite-base/ui";
import { getLineColor } from "@digitalis/suite-base/util/plotColors";
import { stampToTime } from "@digitalis/suite-base/util/time";
import { fontSize, iconSize } from "@digitalis/theme";
import { ErrorIcon, SwatchIcon } from "@digitalis/theme/src/icons";

import classes from "./PlotLegendRow.module.css";
import { PlotPathEditor } from "./PlotPathEditor";
import { formatStat } from "./RangeStats";
import { PLOT_BUTTONS } from "./buttons";
import { isReferenceLinePlotPathType, PlotPath, plotPathDisplayName } from "./utils/config";
import { formatTransform, seriesTransform } from "./utils/seriesTransform";

const {
  toggleSeries: ToggleButton,
  addSeries: AddButton,
  adjustSeries: AdjustButton,
  seriesSettings: SettingsButton,
  deleteSeries: DeleteButton,
} = PLOT_BUTTONS;

type PlotLegendRowProps = Immutable<{
  hasMismatchedDataLength: boolean;
  index: number;
  onClickPath: () => void;
  path: PlotPath;
  paths: PlotPath[];
  value?: unknown;
  valueSource: "hover" | "current";
  savePaths: (paths: PlotPath[]) => void;
  editing: boolean;
  onStartEdit: () => void;
  onEndEdit: () => void;
  supportsStreamModifiers: boolean;
  isAdjusting?: boolean;
  /** Scale and shift this line by hand; unset where the plot draws something else than the values */
  onAdjust?: () => void;
}>;

/**
 * Integers (counters, seconds timestamps) show exactly. Fractions keep four decimals for a steady
 * width, switching to an exponent only where fixed digits stop being readable.
 */
export function formatLegendNumber(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return Math.abs(value) >= 1e5 && Math.abs(value) < 1e15 ? value.toFixed(4) : formatStat(value);
}

function renderValue(value: unknown): string | number | undefined {
  switch (typeof value) {
    case "bigint":
    case "boolean":
      return value.toString();
    case "number":
      return formatLegendNumber(value);
    case "string":
      return value;
    case "object": {
      const time = stampToTime(value);
      return time ? formatLegendNumber(toSec(time)) : undefined;
    }
    default:
      return undefined;
  }
}

export function PlotLegendRow({
  hasMismatchedDataLength,
  index,
  onClickPath,
  path,
  paths,
  savePaths,
  value,
  valueSource,
  editing,
  onStartEdit,
  onEndEdit,
  supportsStreamModifiers,
  isAdjusting = false,
  onAdjust,
}: PlotLegendRowProps): React.JSX.Element {
  const { openPanelSettings } = useWorkspaceActions();
  const { id: panelId } = usePanelContext();
  const { setSelectedPanelIds } = useSelectedPanels();
  const { t } = useTranslation("plot");
  const toggleTitle = usePanelButtonTitle(ToggleButton);
  const adjustTitle = usePanelButtonTitle(AdjustButton);
  const settingsTitle = usePanelButtonTitle(SettingsButton);
  const deleteTitle = usePanelButtonTitle(DeleteButton);

  const { dragRef, isDragging } = useSeriesDrag(editing ? undefined : path.value);

  const openSettings = () => {
    setSelectedPanelIds([panelId]);
    openPanelSettings();
    onClickPath();
  };

  // Editing to a message replaces the series with one per numeric field
  const commitEdit = (values: string[]) => {
    onEndEdit();
    const [first, ...rest] = values;
    if (first == undefined) {
      return;
    }
    const newPaths = paths.slice();
    newPaths.splice(
      index,
      1,
      { ...path, value: first },
      ...rest.map((field) => ({
        value: field,
        enabled: true,
        timestampMethod: path.timestampMethod,
        timestampPath: path.timestampPath,
      })),
    );
    savePaths(newPaths);
  };

  const handleDeletePath: MouseEventHandler<HTMLButtonElement> = (ev) => {
    // Deleting a path is a "quick action" and we want to avoid opening the settings sidebar
    // so whatever sidebar the user is already viewing says active.
    //
    // This prevents the click event from going up to the entire row and showing the sidebar.
    ev.stopPropagation();

    const newPaths = paths.slice();
    if (newPaths.length > 0) {
      newPaths.splice(index, 1);
    }
    savePaths(newPaths);
  };

  const isLine = !isReferenceLinePlotPathType(path) && (path.drawAs ?? "line") === "line";
  const transformText = isLine && onAdjust ? formatTransform(seriesTransform(path)) : "";

  const showPlotValuesInLegend = value != undefined;

  return (
    <div
      className={cx(classes.root, showPlotValuesInLegend && classes.showPlotValue)}
      onClick={openSettings}
    >
      <div className={classes.listIcon}>
        <Checkbox
          className={classes.checkbox}
          checked={path.enabled}
          size="small"
          title={toggleTitle}
          slotProps={{ input: { "aria-label": toggleTitle } }}
          style={{ color: getLineColor(path.color, index) }}
          icon={<ToggleButton.icon style={{ fontSize: fontSize.base }} />}
          checkedIcon={<SwatchIcon style={{ fontSize: iconSize.small }} />}
          onClick={(event) => {
            event.stopPropagation();
          }} // prevent toggling from opening settings
          onChange={() => {
            const newPaths = paths.slice();
            const newPath = newPaths[index];

            if (newPath) {
              newPaths[index] = { ...newPath, enabled: !newPath.enabled };
            }
            savePaths(newPaths);
          }}
        />
      </div>
      <div
        ref={dragRef}
        title={dragRef ? t("dragSeriesHint") : undefined}
        className={cx(
          classes.plotName,
          dragRef != undefined && classes.draggable,
          isDragging && classes.dragging,
        )}
        style={{ gridColumn: !showPlotValuesInLegend ? "span 2" : undefined }}
      >
        {editing ? (
          <PlotPathEditor
            initialValue={path.value}
            placeholder={t("addSeriesPlaceholder")}
            supportsStreamModifiers={supportsStreamModifiers}
            onCommit={commitEdit}
            onCancel={onEndEdit}
          />
        ) : (
          <Typography
            noWrap={showPlotValuesInLegend}
            variant="body2"
            className={cx(!path.enabled && classes.disabledPathLabel)}
            data-testid="plot-legend-row-path-label"
            style={{ flex: "auto" }}
            title={t("editSeriesHint")}
            onClick={(event) => {
              event.stopPropagation();
              onStartEdit();
            }}
          >
            {plotPathDisplayName(path, index)}
          </Typography>
        )}
        {transformText !== "" && !editing && (
          <Typography
            noWrap
            variant="body2"
            color="textSecondary"
            title={t("scaledSeriesHint")}
            data-testid="plot-legend-transform"
          >
            {transformText}
          </Typography>
        )}
        {hasMismatchedDataLength && (
          <Tooltip
            placement="top"
            title="Mismatch in the number of elements in x-axis and y-axis messages"
          >
            <ErrorIcon style={{ fontSize: iconSize.base }} className={classes.errorIcon} />
          </Tooltip>
        )}
      </div>
      {showPlotValuesInLegend && (
        <div className={classes.plotValue}>
          <Typography
            variant="body2"
            align="right"
            noWrap
            title={String(renderValue(value) ?? "")}
            color={valueSource === "hover" ? "warning" : "textSecondary"}
          >
            {renderValue(value)}
          </Typography>
        </div>
      )}
      <div className={classes.actionButton}>
        {onAdjust && isLine && path.enabled && (
          <ButtonBase
            title={adjustTitle}
            aria-label={adjustTitle}
            aria-pressed={isAdjusting}
            onClick={(event) => {
              event.stopPropagation();
              onAdjust();
            }}
            data-testid="adjust-series"
          >
            <AdjustButton.icon style={{ fontSize: fontSize.title }} />
          </ButtonBase>
        )}
        <ButtonBase
          title={settingsTitle}
          aria-label={settingsTitle}
          onClick={(event) => {
            event.stopPropagation();
            openSettings();
          }}
          data-testid="series-settings"
        >
          <SettingsButton.icon style={{ fontSize: fontSize.title }} />
        </ButtonBase>
        <ButtonBase
          title={deleteTitle}
          aria-label={deleteTitle}
          onClick={handleDeletePath}
          data-testid="delete-series"
        >
          <DeleteButton.icon style={{ fontSize: fontSize.title }} />
        </ButtonBase>
      </div>
    </div>
  );
}

/**
 * The legend's last row: "Add series", which turns into an inline path input. In a floating
 * legend with series it only shows while the legend is hovered or focused.
 */
export function PlotLegendAddRow({
  editing,
  onStartEdit,
  onEndEdit,
  onAdd,
  supportsStreamModifiers,
}: {
  editing: boolean;
  onStartEdit: () => void;
  onEndEdit: () => void;
  onAdd: (values: string[]) => void;
  supportsStreamModifiers: boolean;
}): React.JSX.Element {
  const { t } = useTranslation("plot");
  const addTitle = usePanelButtonTitle(AddButton);
  return (
    <div className={classes.root} onClick={onStartEdit}>
      <div className={classes.listIcon}>
        <ButtonBase
          className={classes.checkbox}
          title={addTitle}
          aria-label={addTitle}
          data-testid="add-series"
        >
          <AddButton.icon style={{ fontSize: fontSize.base }} />
        </ButtonBase>
      </div>
      <div className={classes.plotName}>
        {editing ? (
          <PlotPathEditor
            initialValue=""
            placeholder={t("addSeriesPlaceholder")}
            supportsStreamModifiers={supportsStreamModifiers}
            onCommit={(values) => {
              onEndEdit();
              onAdd(values);
            }}
            onCancel={onEndEdit}
          />
        ) : (
          <Typography variant="body2" color="text.secondary">
            {t("addSeries")}
          </Typography>
        )}
      </div>
      <div />
    </div>
  );
}
