// SPDX-License-Identifier: MPL-2.0

import { produce } from "immer";
import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { getPanelTypeFromId, PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

type ConfigById = LayoutData["configById"];

/** Whether this app saved the layout, rather than Foxglove */
type LayoutOrigin = { isOwnLayout: boolean };

/** Id written for a secondary axis that had none; the same one Plot uses for new axes. */
const SECONDARY_AXIS_ID = "secondary";

/**
 * Moves the value of `from` to `to`, translated by `values`. A layout holding both names had the
 * old one in use (this app ignored the other, e.g. in an imported layout), so the old one wins.
 */
function rename(
  config: PanelConfig,
  from: string,
  to: string,
  values: Readonly<Record<string, unknown>> = {},
): void {
  if (!(from in config)) {
    return;
  }
  const value: unknown = config[from];
  delete config[from];
  if (value != undefined) {
    config[to] = typeof value === "string" && Object.hasOwn(values, value) ? values[value] : value;
  }
}

function objectsIn(value: unknown): PanelConfig[] {
  return Array.isArray(value) ? value.filter((item) => _.isPlainObject(item)) : [];
}

function migratePlot(config: PanelConfig, { isOwnLayout }: LayoutOrigin): void {
  rename(config, "timeWindow", "timeWindowMode");
  rename(config, "playheadPosition", "playbackBarPosition");
  rename(config, "timestampFormat", "xAxisDisplayMethod");
  rename(config, "axisScales", "axisScalesMode", { equal: "lockedScales" });
  rename(config, "showYAxisGrid", "showYAxisGridLines");

  const paths = objectsIn(config.paths);
  for (const path of paths) {
    // Foxglove leaves it out for series that are on; this app always writes it
    path.enabled ??= true;
    rename(path, "interpolation", "lineInterpolation");
    rename(path, "xValue", "xValuePath");
    if ("referenceLineDashed" in path) {
      // A series that was a reference line before may still have it; it had no effect there
      const isReferenceLine =
        typeof path.value === "string" && path.value.trim() !== "" && !isNaN(Number(path.value));
      if (path.referenceLineDashed != undefined && isReferenceLine) {
        path.lineStyle = path.referenceLineDashed === false ? "solid" : "dashed";
      }
      delete path.referenceLineDashed;
    }
  }

  migrateSecondaryAxis(config, paths);

  // Foxglove's name for a plot of the latest message's values against each other. Former versions of
  // this app ignored it, so a layout they saved has "custom" in use.
  if (!isOwnLayout && config.xAxisVal === "custom" && config.timeRange === "latest") {
    config.xAxisVal = "currentCustom";
  }
  // Left in, it would change a "custom" axis picked later
  delete config.timeRange;
}

function migrateSecondaryAxis(config: PanelConfig, paths: PanelConfig[]): void {
  const axis: PanelConfig = {};
  // Foxglove's own older form
  if (_.isPlainObject(config.rightYAxis) && config.secondaryAxes == undefined) {
    Object.assign(axis, config.rightYAxis);
  }
  delete config.rightYAxis;
  for (const [from, to] of [
    ["y2AxisLabel", "label"],
    ["showY2AxisLabels", "showTickLabels"],
    ["showY2AxisGrid", "showGridLines"],
    ["minY2Value", "min"],
    ["maxY2Value", "max"],
    ["y2AxisLogScale", "logScale"],
  ] as const) {
    if (config[from] != undefined) {
      axis[to] = config[from];
    }
    delete config[from];
  }

  const isOnOldAxis = (path: PanelConfig) =>
    path.axis === "secondary" || (path.axis == undefined && path.useRightYAxis === true);
  if (!_.isEmpty(axis) || paths.some(isOnOldAxis)) {
    const [first, ...others] = objectsIn(config.secondaryAxes);
    config.secondaryAxes = [{ id: SECONDARY_AXIS_ID, ...first, ...axis }, ...others];
  }
  for (const path of paths) {
    if (isOnOldAxis(path)) {
      path.yAxisId = (config.secondaryAxes as { id: string }[])[0]!.id;
    } else if (path.axis != undefined) {
      delete path.yAxisId;
    }
    delete path.axis;
    delete path.useRightYAxis;
  }
}

function migrateStateTransitions(config: PanelConfig): void {
  for (const path of objectsIn(config.paths)) {
    rename(path, "display", "displayMode");
  }
}

function migrateNotes(config: PanelConfig): void {
  rename(config, "text", "markdown");
}

function migrateGauge(config: PanelConfig): void {
  rename(config, "displayMode", "style", { arc: "dial", slider: "bar" });
}

function migrateTeleop(config: PanelConfig): void {
  rename(config, "stopOnRelease", "autoSendStopOnRelease");
  // Foxglove's `stopButton` is an object: what its on-screen stop button sends
  if (typeof config.stopButton === "string") {
    rename(config, "stopButton", "gamepadStopButton");
  }
}

function migrateMap(config: PanelConfig): void {
  if (_.isEmpty(config.topicStyles)) {
    delete config.topicStyles;
    return;
  }
  rename(config, "topicStyles", "topicConfig");
  for (const style of objectsIn(_.values(config.topicConfig as PanelConfig))) {
    rename(style, "trailSeconds", "timeWindowSeconds");
    // The radius before, the diameter now
    if (typeof style.pointSize === "number") {
      style.pointSize *= 2;
    }
  }
}

const MIGRATIONS: Readonly<Record<string, (config: PanelConfig, origin: LayoutOrigin) => void>> = {
  Plot: migratePlot,
  StateTransitions: migrateStateTransitions,
  Gauge: migrateGauge,
  Notes: migrateNotes,
  Teleop: migrateTeleop,
  map: migrateMap,
};

/**
 * Translates settings saved under this app's former names to the names Foxglove uses. Panels'
 * settings have Foxglove's names wherever both apps have the setting, so layouts work in both.
 *
 * Panels without an old name keep their identity.
 */
export function migrateSettingNames(
  configById: ConfigById,
  origin: LayoutOrigin = { isOwnLayout: false },
): ConfigById {
  return _.mapValues(configById, (config, id) => {
    if (!_.isPlainObject(config)) {
      return config;
    }
    const type = getPanelTypeFromId(id);
    return produce(config, (draft) => {
      if (draft.lichtblickPanelTitle === "") {
        delete draft.lichtblickPanelTitle;
      }
      rename(draft, "lichtblickPanelTitle", PANEL_TITLE_CONFIG_KEY);
      if (Object.hasOwn(MIGRATIONS, type)) {
        MIGRATIONS[type]!(draft, origin);
      }
    });
  });
}
