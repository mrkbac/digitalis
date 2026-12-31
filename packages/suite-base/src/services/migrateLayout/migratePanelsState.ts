// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { MarkOptional } from "ts-essentials";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { normalizeTabs } from "@digitalis/suite-base/util/tabLayout";

import { keepModelUpAxes } from "./keepModelUpAxes";
import { migrateLegacyToNew3DPanels } from "./migrateLegacyToNew3DPanels";
import { migrateLegacyToNewImagePanels } from "./migrateLegacyToNewImagePanels";
import { migrateMarkdownPanels } from "./migrateMarkdownPanels";
import { migrateMosaicLayout } from "./migrateMosaicLayout";
import { migrateSettingNames } from "./migrateSettingNames";

/**
 * Layout data version written by this app. Version 2 stores the layout as a tree of tab groups
 * (`LayoutNode`), versions 3 and 4 (3D and Image panels) have
 * Foxglove's setting names, and in version 5 models without an up axis setting stand as in RViz.
 * Older apps refuse to open a newer version instead of misreading it: they would fill in defaults
 * under the former names, which then replace the settings here.
 */
export const LAYOUT_VERSION = 5;

/**
 * Perform any necessary migrations on old layout data.
 */
export function migratePanelsState(data: MarkOptional<LayoutData, "configById">): LayoutData {
  let result: LayoutData = { ...data, configById: data.configById ?? {} };
  // A newer app wrote this layout: the legacy migrations could drop content they don't recognize.
  if ((result.version ?? 0) > LAYOUT_VERSION) {
    return result;
  }

  result = migrateMosaicLayout(result);
  result = migrateLegacyToNew3DPanels(result);
  result = migrateLegacyToNewImagePanels(result);
  result = migrateMarkdownPanels(result);
  // Foxglove's layouts have no version, or 1
  const isOwnLayout = (data.version ?? 0) >= 2;
  result = { ...result, configById: migrateSettingNames(result.configById, { isOwnLayout }) };
  if ((data.version ?? 0) < 5) {
    result = { ...result, configById: keepModelUpAxes(result.configById) };
  }
  // Panels stacked into one group are shown as a Tab panel.
  result = normalizeTabs(result);
  result.version = Math.max(result.version ?? 0, LAYOUT_VERSION);

  return result;
}
