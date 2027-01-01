// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { IndicatorConfig } from "./types";

export const DEFAULT_FALLBACK_COLOR = "#a0a0a0";

export const DEFAULT_CONFIG: IndicatorConfig = {
  path: "",
  style: "bulb",
  fallbackColor: DEFAULT_FALLBACK_COLOR,
  fallbackLabel: "False",
  rules: [{ operator: "=", rawValue: "true", color: "#68e24a", label: "True" }],
};

/** Seconds of an alert's clip before and after the alert, unless the rule says otherwise. */
export const DEFAULT_CLIP_SEC = 10;
export const MAX_CLIP_SIDE_SEC = 120;
