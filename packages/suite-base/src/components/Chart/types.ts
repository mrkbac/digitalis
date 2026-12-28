// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { ChartData as ChartJsChartData } from "chart.js";

/** What a point of a state transition chart starts, apart from its value. */
export type StateLabel = {
  /** Shown above the point */
  label?: string;
  /** Color of the label and of the line up to the next point */
  labelColor?: string;
  /** Text color of the label when it differs from the line color (e.g. darker on a light theme) */
  labelTextColor?: string;
  constantName?: string;
  /** The distinct states in this stretch of the line, when it holds several */
  states?: string[];
};

type Datum = { x: number; y: number } & StateLabel & {
    /** The original value, rather than the plotted y */
    value?: string | number | bigint | boolean;
  };
export type ObjectData = (Datum | undefined)[];
export type ChartData = ChartJsChartData<"scatter", ObjectData>;
