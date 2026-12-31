// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { defaultPlaybackConfig } from "@digitalis/suite-base/providers/CurrentLayoutProvider/reducers";
import { Layout, layoutIsShared } from "@digitalis/suite-base/services/ILayoutStorage";
import { LAYOUT_VERSION } from "@digitalis/suite-base/services/migrateLayout/migratePanelsState";
import { omitUndefined } from "@digitalis/suite-base/util/omitUndefined";

/**
 * Overridden default layout that may have been provided when self-hosting via Docker
 * */
const staticDefaultLayout = (globalThis as { LICHTBLICK_SUITE_DEFAULT_LAYOUT?: LayoutData })
  .LICHTBLICK_SUITE_DEFAULT_LAYOUT;

export const DEFAULT_GRID_LAYERS = {
  "845139cb-26bc-40b3-8161-8ab60af4baf5": {
    visible: true,
    frameLocked: true,
    label: "Grid",
    instanceId: "845139cb-26bc-40b3-8161-8ab60af4baf5",
    layerId: "foxglove.Grid",
    size: 100,
    divisions: 100,
    lineWidth: 1,
    fadeOut: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    order: 1,
  },
};

/**
 * This is loaded when the user has no layout selected on application launch
 * to avoid presenting the user with a blank layout.
 */
export const defaultLayout: LayoutData =
  staticDefaultLayout ??
  ({
    configById: {
      "3D!18i6zy7": {
        layers: DEFAULT_GRID_LAYERS,
      },
      "RawMessages!os6rgs": {},
      "Image!3mnp456": {},
    },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { ...defaultPlaybackConfig },
    layout: {
      direction: "row",
      children: [
        { panels: ["3D!18i6zy7"] },
        {
          direction: "column",
          children: [{ panels: ["Image!3mnp456"] }, { panels: ["RawMessages!os6rgs"] }],
          sizes: [30, 70],
        },
      ],
      sizes: [70, 30],
    },
    version: LAYOUT_VERSION,
  } satisfies LayoutData);

/** The 3D panel of the built-in default before its grid changed, still stored for most people. */
const EARLIER_DEFAULT_3D = {
  layers: _.mapValues(DEFAULT_GRID_LAYERS, ({ fadeOut: _fadeOut, ...grid }) => ({
    ...grid,
    size: 10,
    divisions: 10,
    color: "#248eff",
  })),
};

/** Whether two layouts show the same panels; the playback speed is no part of that. */
export function hasSamePanels(a: LayoutData, b: LayoutData): boolean {
  return _.isEqual(
    omitUndefined(_.omit(a, "playbackConfig")),
    omitUndefined(_.omit(b, "playbackConfig")),
  );
}

/** Whether these are the panels of the built-in default, or of the one before its grid changed. */
export function hasDefaultPanels(data: LayoutData): boolean {
  return (
    hasSamePanels(data, defaultLayout) ||
    hasSamePanels(data, {
      ...defaultLayout,
      configById: { ...defaultLayout.configById, "3D!18i6zy7": EARLIER_DEFAULT_3D },
    })
  );
}

/** Whether the default follows the open recording. One set up by whoever hosts the app does not. */
export const canFollowRecordings = staticDefaultLayout == undefined;

/**
 * Whether nobody made anything of this layout yet: it is the built-in default, without a single
 * edit but the playback speed. Its panels may then follow what the open recording holds (see useAutomaticLayout).
 */
export function isUntouchedDefault(layout: Layout): boolean {
  return (
    canFollowRecordings &&
    !layoutIsShared(layout) &&
    hasDefaultPanels(layout.baseline.data) &&
    (layout.working == undefined || hasDefaultPanels(layout.working.data))
  );
}
