// SPDX-License-Identifier: MPL-2.0

import { type Time, compare } from "@foxglove/rostime";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";

import { useLatest } from "@digitalis/hooks";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectHasLiveHistory } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import { useLiveStateSamples } from "@digitalis/suite-base/components/PlaybackControls/PinnedState/useLiveStateSamples";
import { useShownPanelStore } from "@digitalis/suite-base/components/shownPanelStore";
import {
  type PanelStepMoments,
  type TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { usePanelStepMoments } from "@digitalis/suite-base/hooks/usePanelStepTopic";
import { EMPTY_PATHS } from "@digitalis/suite-base/panels/StateTransitions/constants";
import { stateTransitionPathDisplayName } from "@digitalis/suite-base/panels/StateTransitions/shared";
import { findStateChange } from "@digitalis/suite-base/panels/StateTransitions/stateChanges";
import type {
  SamplesByPath,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";

/** How long a step waits for data that is still loading; later, a jump would come as a surprise */
const LOADING_TIMEOUT_MS = 10_000;

/** Whether `samples`, which are still loading, hold everything between the two times */
function covers(samples: SamplesByPath[string], a: Time, b: Time): boolean {
  const size = samples?.size() ?? 0;
  return (
    size > 0 &&
    [a, b].every(
      (time) =>
        compare(samples!.receiveTime(0), time) <= 0 &&
        compare(time, samples!.receiveTime(size - 1)) <= 0,
    )
  );
}

/**
 * While the surrounding panel is focused or pinned, the playback bar steps from change to change of
 * its series.
 */
export function useStateStepMoments({
  paths,
  pathStrings,
  itemsPaths,
  recorded,
  loadedPathsRef,
}: {
  paths: readonly StateTransitionPath[];
  pathStrings: readonly string[];
  itemsPaths: readonly string[];
  /** Samples of the recording, and which paths have all of them */
  recorded: readonly SamplesByPath[];
  loadedPathsRef: RefObject<ReadonlySet<string>>;
}): void {
  const panelId = usePanelContext().id;
  const isLive = useMessagePipeline(selectHasLiveHistory);
  const isFocused = useTimelineInteractionState(
    useCallback(
      ({ focusedPanelId, pinnedStep }: TimelineInteractionStateStore) =>
        focusedPanelId === panelId ||
        (pinnedStep != undefined && "panelId" in pinnedStep && pinnedStep.panelId === panelId),
      [panelId],
    ),
  );
  const isShownAlone = useShownPanelStore((state) => state.shownPanelId === panelId);
  // The panel's own live samples start over with every seek
  const live = useLiveStateSamples(
    isLive && (isFocused || isShownAlone) ? pathStrings : EMPTY_PATHS,
    itemsPaths,
  );

  const latest = useLatest({ isLive, live, recorded });
  const waiting = useRef(new Set<() => void>());
  useEffect(() => {
    for (const retry of [...waiting.current]) {
      retry();
    }
  }, [live, recorded]);

  const moments = useMemo((): PanelStepMoments | undefined => {
    const shown = paths.filter(({ value }) => value !== "");
    if (shown.length === 0) {
      return undefined;
    }

    /** The closest change, or "loading" while there may be a closer one */
    const findNow = (
      from: Time,
      direction: "forward" | "backward",
    ): Time | undefined | "loading" => {
      const { current } = latest;
      if (current.isLive) {
        const byPath = current.live?.byPath;
        return byPath && shown.every(({ value }) => byPath[value])
          ? // The oldest message left isn't where its state began
            findStateChange(shown, [byPath], from, direction, () => false)
          : "loading";
      }
      const isLoaded = (path: string) => loadedPathsRef.current.has(path);
      const found = findStateChange(shown, current.recorded, from, direction, isLoaded);
      const isCertain = shown.every(
        ({ value }) =>
          isLoaded(value) ||
          (found != undefined && covers(current.recorded[0]?.[value], from, found)),
      );
      return isCertain ? found : "loading";
    };

    return {
      kind: "changes",
      label: shown.length === 1 ? stateTransitionPathDisplayName(shown[0]!, 0) : undefined,
      find: async (from, direction, signal) => {
        const { promise, resolve } = Promise.withResolvers<Time | undefined>();
        const retry = () => {
          const found = signal.aborted ? undefined : findNow(from, direction);
          if (found !== "loading") {
            resolve(found);
          }
        };
        const giveUp = () => {
          resolve(undefined);
        };
        waiting.current.add(retry);
        signal.addEventListener("abort", giveUp);
        const timeout = setTimeout(giveUp, LOADING_TIMEOUT_MS);
        retry();
        try {
          return await promise;
        } finally {
          clearTimeout(timeout);
          signal.removeEventListener("abort", giveUp);
          waiting.current.delete(retry);
        }
      },
    };
  }, [latest, loadedPathsRef, paths]);
  usePanelStepMoments(moments);
}
