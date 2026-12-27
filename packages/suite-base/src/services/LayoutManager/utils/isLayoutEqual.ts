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
 * Panels fill in config values by themselves, e.g. their defaults when they open. Treating those as
 * user edits would show every opened layout as edited, so a value that is still the one in
 * `filledDefaults` (see addFilledDefaults) is no difference. Undefined values are the same as
 * missing ones.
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

    const filled = filledDefaults[panelId] ?? {};
    for (const key of Object.keys({ ...panelConfigBaseline, ...panelConfigCurrent })) {
      const value = panelConfigCurrent[key];
      const isFilled = key in filled && _.isEqual(value, filled[key]);
      if (!isFilled && !_.isEqual(value, panelConfigBaseline[key])) {
        return false;
      }
    }
  }

  return true;
}
