// SPDX-License-Identifier: MPL-2.0

import type { TFunction } from "i18next";
import * as THREE from "three";

import type { PanelContextMenuItem } from "@digitalis/suite-base/components/PanelContextMenu";
import clipboard from "@digitalis/suite-base/util/clipboard";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";

import type { Renderer } from "./Renderer";
import type { PickedPosition } from "./renderables/MeasurementTool";

const formatPosition = ({ x, y, z }: THREE.Vector3): string =>
  [x, y, z].map((value) => value.toFixed(3)).join(", ");

/**
 * Actions on the position under a right-click or long press on the 3D canvas. The position is
 * picked right away, so playback moving the scene under the open menu doesn't change it.
 */
export function positionMenuItems(
  renderer: Renderer,
  { clientX, clientY }: ContextPress,
  t: TFunction<"panelContextMenu">,
): PanelContextMenuItem[] {
  const tool = renderer.measurementTool;
  const rect = renderer.gl.domElement.getBoundingClientRect();
  const picked = tool.pickPosition(new THREE.Vector2(clientX - rect.left, clientY - rect.top));
  const withPosition = (action: (position: PickedPosition) => void | Promise<void>) => () => {
    picked
      .then(async (position) => {
        if (!position) {
          throw new Error(t("noPosition"));
        }
        await action(position);
      })
      .catch((error: unknown) => {
        renderer.displayTemporaryError?.(error instanceof Error ? error.message : String(error));
      });
  };

  const { fixed, display } = tool.positionFrames();
  const copyItem = (frame: string, of: (position: PickedPosition) => THREE.Vector3) => ({
    type: "item" as const,
    label: t("copyPosition"),
    detail: frame,
    onclick: withPosition(async (position) => {
      await clipboard.copy(formatPosition(of(position)));
    }),
  });
  const draftState = tool.getDraftState();
  return [
    ...(draftState != undefined
      ? [
          {
            type: "item" as const,
            label: t("finishMeasurement"),
            disabled: draftState === "incomplete",
            onclick: () => {
              tool.finishMeasurement();
            },
          },
          { type: "divider" as const },
        ]
      : []),
    copyItem(fixed, (position) => position.fixed),
    ...(display != undefined ? [copyItem(display, (position) => position.display)] : []),
    // Would throw away the points placed so far, or start next to picking frames
    ...(draftState == undefined && !renderer.framePicking
      ? [
          { type: "divider" as const },
          {
            type: "item" as const,
            label: t("measureFromHere"),
            onclick: withPosition((position) => {
              tool.measureFrom(position);
            }),
          },
        ]
      : []),
  ];
}
