// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { type PaletteMode, darken } from "@mui/material";

import { presence } from "@digitalis/suite-base/panels/Plot/utils/config";
import { PanelConfig } from "@digitalis/suite-base/types/panels";

import { ImmutableDataset, StateTransitionConfig, StateTransitionPath } from "./types";

export function stateTransitionPathDisplayName(
  path: Readonly<StateTransitionPath>,
  index: number,
): string {
  const value = presence(path.value);
  const condition = presence(path.condition);
  return (
    presence(path.label) ??
    (value != undefined && condition != undefined ? `${value} ${condition}` : value) ??
    `Series ${index + 1}`
  );
}

/** Same as the transition labels: light state colors need darker text on a light background. */
export function laneTextColor(color: string, mode: PaletteMode): string {
  return mode === "light" ? darken(color, 0.45) : color;
}

export function datasetContainsArray(dataset: ImmutableDataset): boolean {
  // We need to detect when the path produces more than one data point,
  // since that is invalid input
  let any = false;
  for (const samples of dataset) {
    for (let i = 0; i < (samples?.size() ?? 0); i++) {
      if (samples!.sampleValue(i).count <= 1) {
        return false;
      }
      any = true;
    }
  }
  return any;
}

/** The config without a series on the playback bar, which has room for one of all panels' series */
export function withoutPlaybackBar(config: PanelConfig): PanelConfig {
  const { paths } = config as Partial<StateTransitionConfig>;
  return paths?.some(({ onPlaybackBar }) => onPlaybackBar === true) === true
    ? { ...config, paths: paths.map((path) => ({ ...path, onPlaybackBar: undefined })) }
    : config;
}
