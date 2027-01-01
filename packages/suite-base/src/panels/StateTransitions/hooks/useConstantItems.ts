// SPDX-License-Identifier: MPL-2.0

import { useMemo } from "react";
import { useDebounce } from "use-debounce";

import { useShallowMemo } from "@digitalis/hooks";
import { parseConstantPath } from "@digitalis/message-path";
import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import {
  NO_MESSAGE,
  useCachedGetMessagePathDataItems,
} from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectEndTime,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { LIVE_REDRAW_MS } from "@digitalis/suite-base/panels/StateTransitions/constants";
import type {
  SamplesByPath,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";

/** Whether a series reads a topic, unlike `2 * 4` */
export const hasTopic = ({ value }: Pick<StateTransitionPath, "value">): boolean =>
  parseConstantPath(value) == undefined;

/** The series that read no topic: one state from the start to the end */
export function useConstantItems(paths: readonly StateTransitionPath[]): SamplesByPath {
  const constantPaths = useShallowMemo(
    paths.filter((path) => !hasTopic(path)).map(({ value }) => value),
  );
  const decode = useCachedGetMessagePathDataItems(constantPaths);
  const start = useMessagePipeline(selectStartTime);
  const isNeeded = constantPaths.length > 0;
  // On live sources the end moves with every frame
  const [end] = useDebounce(
    useMessagePipeline((ctx) => (isNeeded ? selectEndTime(ctx) : undefined)),
    LIVE_REDRAW_MS,
    { maxWait: LIVE_REDRAW_MS },
  );

  return useMemo(() => {
    const result: Record<string, PathSampleColumns> = {};
    if (!start || !end) {
      return result;
    }
    for (const path of constantPaths) {
      const items = decode(path, NO_MESSAGE) ?? [];
      const only = items.length === 1 ? items[0] : undefined;
      const columns = new PathSampleColumns(4);
      columns.keepItems();
      for (const time of [start, end]) {
        columns.push({
          receiveTime: time,
          headerStamp: time,
          count: items.length,
          value: only?.value,
          constantName: undefined,
          items: items.map(({ value }) => ({ count: 1, value, constantName: undefined })),
        });
      }
      result[path] = columns;
    }
    return result;
  }, [constantPaths, decode, end, start]);
}
