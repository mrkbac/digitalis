// SPDX-License-Identifier: MPL-2.0

import type { IndicatorConfig, IndicatorRule } from "./types";

/** Whether the rule plays a sound or notifies: what Mute silences and a test alert plays. */
export function hasAlert(rule: IndicatorRule | undefined): boolean {
  return (rule?.alertSound ?? "none") !== "none" || rule?.alertNotify === true;
}

/** Whether anything happens when the rule starts matching. */
export function isAlerting(rule: IndicatorRule): boolean {
  return hasAlert(rule) || rule.alertPause === true || rule.alertClip === true;
}

/** Whether the panel has something to do while it isn't shown. Saved configs may lack anything. */
export function hasActiveAlerts({ rules, alertsMuted }: Partial<IndicatorConfig>): boolean {
  return (
    rules?.some((rule) =>
      alertsMuted === true ? rule.alertPause === true || rule.alertClip === true : isAlerting(rule),
    ) === true
  );
}
