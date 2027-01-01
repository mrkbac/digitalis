// SPDX-License-Identifier: MPL-2.0

import { lazy, Suspense } from "react";
import { useStore } from "zustand";

import { frameTransformsStore } from "./store";

const FrameTransformsReader = lazy(
  async () =>
    await import("@digitalis/suite-base/components/FrameTransforms/FrameTransformsReader"),
);

/** Reads the transforms while a path like `/odom.pose.pose.@in("map")` is shown */
export function FrameTransformsSync(): React.JSX.Element | undefined {
  const isUsed = useStore(frameTransformsStore, ({ users }) => users > 0);
  return isUsed ? (
    <Suspense>
      <FrameTransformsReader />
    </Suspense>
  ) : undefined;
}
