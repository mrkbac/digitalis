// SPDX-License-Identifier: MPL-2.0

import { useMemo } from "react";

import {
  useFrameTransforms,
  variablesWithFrames,
} from "@digitalis/suite-base/components/FrameTransforms/store";

import useGlobalVariables, { GlobalVariables } from "./useGlobalVariables";

/** What fillInGlobalVariablesInPath fills into `paths`: the variables, and transforms for `.@in` */
export function usePathVariables(paths: readonly string[]): GlobalVariables {
  const { globalVariables } = useGlobalVariables();
  const transforms = useFrameTransforms(paths);
  return useMemo(
    () => variablesWithFrames(globalVariables, transforms),
    [globalVariables, transforms],
  );
}
