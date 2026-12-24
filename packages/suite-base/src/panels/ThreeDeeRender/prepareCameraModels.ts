// SPDX-License-Identifier: MPL-2.0

import { filterMap } from "@digitalis/den/collection";
import { CameraModelsMap } from "@digitalis/den/image/types";
import { Immutable, MessageEvent } from "@digitalis/suite";

import { normalizeCameraInfo } from "./renderables/projections";

/**
 * Load the camera models that `messages` need and that run outside the app's page. The renderer
 * builds models synchronously, so they must be there before it sees the messages.
 * @returns undefined when there is nothing to wait for
 */
export function prepareCameraModels(
  messages: Immutable<MessageEvent[]> | undefined,
  cameraModels: Immutable<CameraModelsMap>,
): Promise<void> | undefined {
  if (!messages || cameraModels.size === 0) {
    return undefined;
  }
  const pending = filterMap(messages, ({ message }): Promise<void> | undefined => {
    const calibration = message as Parameters<typeof normalizeCameraInfo>[0] | undefined;
    const model = cameraModels.get(calibration?.distortion_model ?? "");
    return calibration && model?.prepare?.(normalizeCameraInfo(calibration));
  });
  return pending.length > 0 ? Promise.all(pending).then(() => {}) : undefined;
}
