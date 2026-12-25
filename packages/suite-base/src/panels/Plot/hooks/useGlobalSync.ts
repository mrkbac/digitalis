// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Dispatch, SetStateAction, useEffect } from "react";

import { useGuaranteedContext } from "@digitalis/hooks";
import { Immutable } from "@digitalis/suite";
import { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import {
  TimelineInteractionStateContext,
  TimelineInteractionStateStore,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { PlotCoordinator } from "@digitalis/suite-base/panels/Plot/PlotCoordinator";

// Only bounds a user zoomed or panned to: TimeBasedChart (State Transitions) also publishes its
// automatic data range, which would reset this plot's zoom on every redraw
const selectGlobalBounds = (store: TimelineInteractionStateStore) =>
  store.globalBounds?.userInteraction === false ? undefined : store.globalBounds;

const useGlobalSync = (
  coordinator: PlotCoordinator | undefined,
  setCanReset: Dispatch<SetStateAction<boolean>>,
  { shouldSync }: { shouldSync: boolean },
  subscriberId: string,
): void => {
  const store = useGuaranteedContext(TimelineInteractionStateContext);

  // Subscribed instead of selected with a hook: the bounds change with every step of a zoom or pan,
  // and only the chart needs them, so the panel does not render again
  useEffect(() => {
    if (!coordinator || !shouldSync) {
      return;
    }
    let latest: ReturnType<typeof selectGlobalBounds>;
    const syncBounds = (bounds: typeof latest) => {
      latest = bounds;
      if (bounds?.sourceId !== subscriberId) {
        coordinator.setGlobalBounds(bounds);
      }
    };
    syncBounds(selectGlobalBounds(store.getState()));
    return store.subscribe((state) => {
      const bounds = selectGlobalBounds(state);
      if (bounds !== latest) {
        syncBounds(bounds);
      }
    });
  }, [coordinator, shouldSync, store, subscriberId]);

  useEffect(() => {
    if (!coordinator) {
      return;
    }

    const onTimeseriesBounds = (newBounds: Immutable<Bounds1D>) => {
      store.getState().setGlobalBounds({
        min: newBounds.min,
        max: newBounds.max,
        sourceId: subscriberId,
        userInteraction: true,
      });
    };

    coordinator.on("timeseriesBounds", onTimeseriesBounds);
    coordinator.on("viewportChange", setCanReset);
    return () => {
      coordinator.off("timeseriesBounds", onTimeseriesBounds);
      coordinator.off("viewportChange", setCanReset);
    };
  }, [coordinator, setCanReset, store, subscriberId]);
};

export default useGlobalSync;
