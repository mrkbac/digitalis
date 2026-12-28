// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time } from "@foxglove/rostime";

import { SettingsTreeNodeActionItem } from "@digitalis/suite";
import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import type { SelectRow } from "@digitalis/suite-base/panels/StateTransitions/arrayRows";
import type { StateTransitionRow } from "@digitalis/suite-base/panels/StateTransitions/hooks/types";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { TimestampMethod } from "@digitalis/suite-base/util/time";

export type StateTransitionPath = {
  color?: string;
  value: string;
  /** Optional comparison such as `> 2` or `== "ERROR"`; the series then shows true/false bands. */
  condition?: string;
  label?: string;
  enabled?: boolean;
  timestampMethod: TimestampMethod;
  /** "step" draws each state on its own lane, joined at each change. Default "bar". */
  displayMode?: "bar" | "step";
  /** Colors the playback bar by this state. One series of all panels' at a time. */
  onPlaybackBar?: boolean;
  /** Splits a path matching several values into rows. Default "none". */
  arrayExpansion?: "none" | ArrayExpansion;
};

/** One row per array element, or one per value observed while the array holds it. */
export type ArrayExpansion = "byIndex" | "byValue";

export type StateTransitionConfig = {
  isSynced: boolean;
  paths: StateTransitionPath[];
  xAxisMaxValue?: number;
  xAxisMinValue?: number;
  xAxisRange?: number;
  xAxisLabel?: string;
  showPoints?: boolean;
  [PANEL_TITLE_CONFIG_KEY]?: string;
};

export type StateTransitionPanelProps = {
  config: StateTransitionConfig;
  saveConfig: SaveConfig<StateTransitionConfig>;
};

export type PathLegendProps = {
  paths: StateTransitionPath[];
  /** One per path, from useStateTransitionsData. */
  rows: readonly StateTransitionRow[];
  setFocusedPath: (value: string[] | undefined) => void;
  saveConfig: SaveConfig<StateTransitionConfig>;
};

export type PathState = {
  path: StateTransitionPath;
  // Whether the data the path refers to resolves to more than one value
  isArray: boolean;
};

export type AxisTreeField = {
  value: number | undefined;
  label: string;
  help: string;
  error?: string | undefined;
};

export type SeriesAction = Pick<SettingsTreeNodeActionItem, "label" | "icon" | "id">;

export enum SeriesActionId {
  ADD = "add-series",
  DELETE = "delete-series",
}

export type MessageDatasetArgs = {
  path: StateTransitionPath;
  startTime: Time;
  y: number;
  pathIndex: number;
  blocks: readonly (PathSampleColumns | undefined)[];
  showPoints: boolean;
  /** Darken label text so light segment colors stay readable on a light background. */
  darkenLabels?: boolean;
  /** Draws one row of an expanded array path (see arrayRows). */
  selectRow?: SelectRow;
};

export type ValidQueriedDataValue = number | string | boolean | bigint;

export type ValueAtTime = {
  value: ValidQueriedDataValue;
  constantName: string | undefined;
};

export type ImmutableDataset = readonly (PathSampleColumns | undefined)[];

/** Decoded samples per message path, from a recorded range or a live history. */
export type SamplesByPath = Readonly<Record<string, PathSampleColumns | undefined>>;
