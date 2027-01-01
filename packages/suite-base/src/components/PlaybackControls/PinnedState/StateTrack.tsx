// SPDX-License-Identifier: MPL-2.0

import { subtract, toSec } from "@foxglove/rostime";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { parseMessagePath } from "@digitalis/message-path";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  getTopicToSchemaNameMap,
  selectEndTime,
  selectHasLiveHistory,
  selectPlayerId,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import {
  hasTopic as readsTopic,
  useConstantItems,
} from "@digitalis/suite-base/panels/StateTransitions/hooks/useConstantItems";
import { useDecodedMessageRange } from "@digitalis/suite-base/panels/StateTransitions/hooks/useDecodedMessageRange";
import { stateTransitionPathDisplayName } from "@digitalis/suite-base/panels/StateTransitions/shared";
import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";

import classes from "./StateTrack.module.css";
import { layoutSegments, segmentAt, stateSegments } from "./stateSegments";
import type { FindState, StateSamples } from "./types";
import { useLiveStateSamples } from "./useLiveStateSamples";

/** How far from a short state the pointer still means it */
const REACH_PX = 6;

type TrackProps = {
  path: StateTransitionPath;
  /** Set to what finds the state under the pointer, for the scrubber's tooltip */
  findStateRef: React.RefObject<FindState | undefined>;
};

function Track({
  path,
  findStateRef,
  samples: { byPath, start, end },
}: TrackProps & { samples: StateSamples }): React.JSX.Element {
  const { width = 0, height = 0, ref: sizeRef } = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const columns = byPath[path.value];
  const size = columns?.size();
  const endSec = toSec(subtract(end, start));
  const drawn = useMemo(
    () =>
      columns && size != undefined
        ? layoutSegments(stateSegments(columns, path, start, endSec), endSec, width)
        : [],
    // The columns grow in place
    [columns, size, endSec, path, start, width],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }
    canvas.width = Math.round(width * devicePixelRatio);
    canvas.height = Math.round(height * devicePixelRatio);
    ctx.scale(devicePixelRatio, devicePixelRatio);
    for (const { left, width: segmentWidth, segment } of drawn) {
      // Over the long one before it, whose color can be translucent
      ctx.clearRect(left, 0, segmentWidth, height);
      ctx.fillStyle = segment.color;
      ctx.fillRect(left, 0, segmentWidth, height);
    }
  }, [drawn, height, width]);

  useEffect(() => {
    const name = stateTransitionPathDisplayName(path, 0);
    findStateRef.current = (fraction) => {
      const state = segmentAt(drawn, fraction * width, REACH_PX);
      return state && { name, label: state.label };
    };
    return () => {
      findStateRef.current = undefined;
    };
  }, [drawn, findStateRef, path, width]);

  return (
    <div ref={sizeRef} className={classes.root} data-testid="state-track">
      <canvas ref={canvasRef} className={classes.canvas} />
    </div>
  );
}

function RecordedTrack(props: TrackProps): React.JSX.Element | undefined {
  const { value } = props.path;
  const values = useMemo(() => [value], [value]);
  const topics = useMemo(() => [parseMessagePath(value)?.topicName ?? ""], [value]);
  const [byPath] = useDecodedMessageRange(topics, values, values);
  const start = useMessagePipeline(selectStartTime);
  const end = useMessagePipeline(selectEndTime);
  const samples = useMemo(
    () => (byPath && start && end ? { byPath, start, end } : undefined),
    [byPath, end, start],
  );
  return samples && <Track {...props} samples={samples} />;
}

function LiveTrack(props: TrackProps): React.JSX.Element | undefined {
  const { value } = props.path;
  const samples = useLiveStateSamples(useMemo(() => [value], [value]));
  return samples && <Track {...props} samples={samples} />;
}

/** A state that reads no topic, like `2 * 4`: the same at all times */
function ConstantTrack(props: TrackProps): React.JSX.Element | undefined {
  const { path } = props;
  const byPath = useConstantItems(useMemo(() => [path], [path]));
  const start = useMessagePipeline(selectStartTime);
  const end = useMessagePipeline(selectEndTime);
  const samples = useMemo(
    () => (start && end ? { byPath, start, end } : undefined),
    [byPath, end, start],
  );
  return samples && <Track {...props} samples={samples} />;
}

/** Colors the scrubber's track by a pinned state. */
export function StateTrack(props: TrackProps): React.JSX.Element | undefined {
  const isLive = useMessagePipeline(selectHasLiveHistory);
  const playerId = useMessagePipeline(selectPlayerId);
  const hasStarted = useMessagePipeline(selectStartTime) != undefined;
  // A script's output is there only once the script is registered, e.g. after a layout switch
  const topicName = parseMessagePath(props.path.value)?.topicName ?? "";
  const isConstant = !readsTopic(props.path);
  const hasTopic = useMessagePipeline(
    useCallback(
      (ctx: MessagePipelineContext) => Object.hasOwn(getTopicToSchemaNameMap(ctx), topicName),
      [topicName],
    ),
  );
  if (hasStarted && isConstant) {
    return <ConstantTrack key={playerId} {...props} />;
  }
  if (!hasStarted || !hasTopic) {
    return undefined;
  }
  return isLive ? (
    <LiveTrack key={playerId} {...props} />
  ) : (
    <RecordedTrack key={playerId} {...props} />
  );
}
