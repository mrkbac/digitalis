// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { ros1 } from "@foxglove/rosmsg-msgs-common";

import type { RawMessagesPanelConfig } from "./types";

// Strings longer than this many characters will start off collapsed.
export const COLLAPSE_TEXT_OVER_LENGTH = 512;
export const CUSTOM_METHOD = "custom";
export const DATA_ARRAY_PREVIEW_LIMIT = 20;
export const diffArrow = "->";
export const FONT_SIZE_OPTIONS = [8, 9, 10, 11, 12, 14, 16, 18, 24, 30, 36, 48, 60, 72];
export const PATH_NAME_AGGREGATOR = "~";
export const PREV_MSG_METHOD = "previous message";
export const ROS1_COMMON_MSG_PACKAGES = new Set(Object.keys(ros1).map((key) => key.split("/")[0]!));

export const RAW_MESSAGES_DEFAULT_CONFIG: RawMessagesPanelConfig = {
  diffEnabled: false,
  diffMethod: CUSTOM_METHOD,
  diffTopicPath: "",
  showFullMessageForDiff: false,
  topicPath: "",
  fontSize: undefined,
};

export const TREE_NODE_INDENTATION = 16;
export const SCROLLL_OVERSCAN = 5;
export const DEFAULT_FONT_SIZE = 12;

/** Longest key, in characters, that widens the aligned value column; longer keys push their value. */
export const MAX_KEY_COLUMN_CH = 32;
