// SPDX-License-Identifier: MPL-2.0

import { useContext, useEffect } from "react";

import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import {
  type PanelStepMoments,
  TimelineInteractionStateContext,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";

/**
 * Names the topic the surrounding panel is about, e.g. the one a Table shows. While the panel is
 * focused, the playback bar steps by that topic's messages. `undefined`: it is about no single one.
 */
export function usePanelStepTopic(topic: string | undefined): void {
  const panelId = usePanelContext().id;
  const store = useContext(TimelineInteractionStateContext);
  useEffect(() => {
    if (!store) {
      return;
    }
    store.getState().setPanelStepTopic(panelId, topic);
    return () => {
      store.getState().setPanelStepTopic(panelId, undefined);
    };
  }, [panelId, store, topic]);
}

/**
 * Offers the moments the surrounding panel is about, e.g. the state changes it draws. While the
 * panel is focused, the playback bar steps by those. `undefined`: it has none.
 */
export function usePanelStepMoments(moments: PanelStepMoments | undefined): void {
  const panelId = usePanelContext().id;
  const store = useContext(TimelineInteractionStateContext);
  useEffect(() => {
    if (!store) {
      return;
    }
    store.getState().setPanelStepMoments(panelId, moments);
    return () => {
      store.getState().setPanelStepMoments(panelId, undefined);
    };
  }, [moments, panelId, store]);
}
