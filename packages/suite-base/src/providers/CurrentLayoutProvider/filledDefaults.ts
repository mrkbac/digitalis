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
