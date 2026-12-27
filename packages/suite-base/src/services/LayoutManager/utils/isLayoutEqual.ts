// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { omitUndefined } from "@digitalis/suite-base/util/omitUndefined";

/**
 * isLayoutEqual compares two LayoutData instances for "equality". If the two instances are
 * considered "equal" then the function returns true. If the two instances are not equal it returns
 * false.
 *
 * Panels add their default config keys during initialization. Treating those as user edits would
 * show every opened layout as edited, so config keys (also of panels without a config yet) that are
 * new in `current` are ignored while they hold the value in `filledDefaults`, see addFilledDefaults.
 * Undefined values are ignored too. Any other difference counts.
 */
export function isLayoutEqual(
  baseline: LayoutData,
  current: LayoutData,
  filledDefaults: LayoutData["configById"] = {},
): boolean {
  const { configById: configByIdBaseline, ...restBaseline } = baseline;
  const { configById: configByIdCurrent, ...restCurrent } = current;

  // All top-level fields other than configById must be deeply equal.
  // Strip keys whose value is undefined in current so extra undefined entries don't
  // register as differences (preserving the original behaviour).
  const strippedRestCurrent = omitUndefined(restCurrent);
  if (!_.isEqual(omitUndefined(restBaseline), strippedRestCurrent)) {
    return false;
  }

  const panelIds = new Set([...Object.keys(configByIdBaseline), ...Object.keys(configByIdCurrent)]);
  for (const panelId of panelIds) {
    const panelConfigBaseline = configByIdBaseline[panelId] ?? {};
    const panelConfigCurrent = configByIdCurrent[panelId] ?? {};

    for (const configKey of Object.keys(panelConfigBaseline)) {
      if (!_.isEqual(panelConfigBaseline[configKey], panelConfigCurrent[configKey])) {
        return false;
      }
    }
    for (const [configKey, value] of Object.entries(panelConfigCurrent)) {
      if (
        !_.isUndefined(value) &&
        !(configKey in panelConfigBaseline) &&
        !_.isEqual(value, filledDefaults[panelId]?.[configKey])
      ) {
        return false;
      }
    }
  }

  return true;
}
