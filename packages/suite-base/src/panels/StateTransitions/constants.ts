// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  SamplesByPath,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";

export const EMPTY_ITEMS_BY_PATH: SamplesByPath = {};
/**
 * Samples kept per path (20 bytes each), live or over a recorded range. Past this, repeats are
 * thinned first (value changes and matches stay exact), then every other sample, so the whole
 * history stays visible. See PathSampleColumns.
 */
export const MAX_SAMPLES_PER_PATH = 1_000_000;
/** How often the chart takes live updates. */
export const LIVE_REDRAW_MS = 250;
export const EMPTY_TOPICS: string[] = [];
export const EMPTY_PATHS: string[] = [];

export const DEFAULT_STATE_TRANSITION_PATH: StateTransitionPath = Object.freeze({
  value: "",
  timestampMethod: "receiveTime",
});

export const TRANSITIONABLE_ROS_TYPES = [
  "bool",
  "int8",
  "uint8",
  "int16",
  "uint16",
  "int32",
  "uint32",
  "int64",
  "uint64",
  "string",
];
