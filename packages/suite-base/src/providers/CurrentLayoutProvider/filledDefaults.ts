// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig } from "@digitalis/suite-base/types/panels";

/**
 * The config values, by panel id and key, that panels filled in themselves since the layout was
 * loaded. A layout that only differs in these is unedited.
 */
export type FilledDefaults = LayoutData["configById"];

/**
 * Adds what panels just filled in, going from `before` to `after`. A value the user changed since
 * `baseline` (the layout as last saved) stays an edit, also when a panel changes it further.
 */
export function addFilledDefaults(
  filled: FilledDefaults,
  { baseline, before, after }: Record<"baseline" | "before" | "after", LayoutData["configById"]>,
): FilledDefaults {
  const next = { ...filled };
  for (const [panelId, config] of Object.entries(after)) {
    const previous = before[panelId];
    if (config === previous) {
      continue;
    }
    const untouched: PanelConfig = { ...baseline[panelId], ...filled[panelId] };
    const values = _.pickBy(
      config,
      (value, key) =>
        !_.isEqual(value, previous?.[key]) && _.isEqual(previous?.[key], untouched[key]),
    );
    next[panelId] = { ...filled[panelId], ...values };
  }
  return next;
}

/**
 * Keeps only the values for which `isKept` is true. Others are edits from now on, also when they
 * equal what the panel once filled in.
 */
function keepFilledDefaults(
  filled: FilledDefaults,
  isKept: (value: unknown, panelId: string, key: string) => boolean,
): FilledDefaults {
  return _.mapValues(filled, (values, panelId) =>
    _.pickBy(values, (value, key) => isKept(value, panelId, key)),
  );
}

/**
 * Drops what the user just picked, going from `before` to `after`, over a different saved value.
 * Without a saved value the panel fills in the same default again.
 */
export function dropPickedDefaults(
  filled: FilledDefaults,
  { baseline, before, after }: Record<"baseline" | "before" | "after", LayoutData["configById"]>,
): FilledDefaults {
  return keepFilledDefaults(filled, (value, panelId, key) => {
    const saved = baseline[panelId]?.[key];
    const isPicked =
      after[panelId] !== before[panelId] &&
      _.isEqual(after[panelId]?.[key], value) &&
      !_.isEqual(before[panelId]?.[key], value);
    return !isPicked || saved == undefined || _.isEqual(saved, value);
  });
}

/** Drops values whose saved value changed: they were filled in over the old one. */
export function rebaseFilledDefaults(
  filled: FilledDefaults,
  oldBaseline: LayoutData["configById"],
  newBaseline: LayoutData["configById"],
): FilledDefaults {
  return keepFilledDefaults(filled, (_value, panelId, key) =>
    _.isEqual(oldBaseline[panelId]?.[key], newBaseline[panelId]?.[key]),
  );
}
