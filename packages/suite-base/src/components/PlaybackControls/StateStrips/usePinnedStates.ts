// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useCallback, useRef } from "react";

import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import type {
  StateTransitionConfig,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";
import { getPanelTypeFromId } from "@digitalis/suite-base/util/layout";
import { getAllPanelIds } from "@digitalis/suite-base/util/tabLayout";

type LayoutData = NonNullable<NonNullable<LayoutState["selectedLayout"]>["data"]>;

/** The State Transitions series of a layout shown on the playback bar, from hidden panels too. */
export function pinnedStatesOf(data: LayoutData): StateTransitionPath[] {
  const pinned = getAllPanelIds(data)
    .filter((id) => getPanelTypeFromId(id) === "StateTransitions")
    .flatMap((id) => {
      const config = data.configById[id] as Partial<StateTransitionConfig> | undefined;
      return config?.paths ?? [];
    })
    .filter(
      ({ onPlaybackBar, value, arrayExpansion }) =>
        onPlaybackBar === true && value !== "" && (arrayExpansion ?? "none") === "none",
    );
  // The same state in two panels is one strip
  return _.uniqBy(pinned, ({ value, condition, timestampMethod }) =>
    JSON.stringify([value, condition, timestampMethod]),
  );
}

/** The same array until one of the pinned series changes */
export function usePinnedStates(): StateTransitionPath[] {
  const previous = useRef<StateTransitionPath[]>([]);
  return useCurrentLayoutSelector(
    useCallback((state: LayoutState) => {
      const data = state.selectedLayout?.data;
      const pinned = data ? pinnedStatesOf(data) : [];
      if (!_.isEqual(pinned, previous.current)) {
        previous.current = pinned;
      }
      return previous.current;
    }, []),
  );
}
