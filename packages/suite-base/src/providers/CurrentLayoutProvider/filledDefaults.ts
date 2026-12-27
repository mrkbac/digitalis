// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";

/**
 * The config values, by panel id and key, that panels filled in themselves since the layout was
 * loaded. A layout that only gained these is unedited.
 */
export type FilledDefaults = LayoutData["configById"];

/** Adds what panels just filled in, going from `before` to `after`. */
export function addFilledDefaults(
  filled: FilledDefaults,
  before: LayoutData,
  after: LayoutData,
): FilledDefaults {
  const next = { ...filled };
  for (const [panelId, config] of Object.entries(after.configById)) {
    const previous = before.configById[panelId];
    if (config === previous) {
      continue;
    }
    // A value the user chose (neither missing nor filled in before) stays an edit
    const values = _.pickBy(
      config,
      (value, key) =>
        !_.isEqual(value, previous?.[key]) &&
        (_.isUndefined(previous?.[key]) || _.isEqual(previous[key], filled[panelId]?.[key])),
    );
    next[panelId] = { ...filled[panelId], ...values };
  }
  return next;
}
