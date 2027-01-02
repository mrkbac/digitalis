// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { showToast } from "@digitalis/suite-base/ui/toast";

import { DEFAULT_CLIP_SEC } from "./constants";
import { IndicatorRule } from "./types";

/** Keeps the clip of a rule's alert, and says so once it is written. */
export async function keepClip(
  context: BuiltinPanelExtensionContext,
  rule: IndicatorRule,
  at: Time | undefined,
): Promise<void> {
  const result = await context.unstable_keepLiveClip?.({
    at,
    beforeSec: rule.clipBeforeSec ?? DEFAULT_CLIP_SEC,
    afterSec: rule.clipAfterSec ?? DEFAULT_CLIP_SEC,
    label: rule.label,
  });
  switch (result?.type) {
    case undefined:
    case "covered":
      return;
    case "kept": {
      const length = `${Math.round(result.durationSec)} s${result.isPartial ? ", shorter than set" : ""}`;
      showToast(`Kept a clip of “${rule.label}” (${length}). It is in Live recordings.`, {
        variant: "success",
      });
      return;
    }
    case "limit":
      showToast(
        `This connection has ${result.maxClips} clips. Further alerts keep none, so that they don’t replace older clips.`,
        { variant: "warning" },
      );
      return;
    case "tooOld":
      showToast(
        `No clip of “${rule.label}”: playback is further back than the Live history in memory.`,
        { variant: "warning" },
      );
      return;
    case "failed":
      showToast(`Couldn’t keep a clip: ${result.error.message}`, { variant: "error" });
  }
}
