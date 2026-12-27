// SPDX-License-Identifier: MPL-2.0

import { Time, add, fromSec, subtract, toSec } from "@foxglove/rostime";
import { Tooltip, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { makeStyles } from "tss-react/mui";

import { useShallowMemo } from "@digitalis/hooks";
import { parseMessagePath } from "@digitalis/message-path";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectEndTime,
  selectHasLiveHistory,
  selectPlayerId,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import { useDecodedMessageRange } from "@digitalis/suite-base/panels/StateTransitions/hooks/useDecodedMessageRange";
import { stateTransitionPathDisplayName } from "@digitalis/suite-base/panels/StateTransitions/shared";
import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";

import { StateSegment, layoutSegments, segmentAt, stateSegments } from "./stateSegments";
import type { StateSamples } from "./types";
import { useLiveStateSamples } from "./useLiveStateSamples";

const STRIP_HEIGHT = 6;
/** How far from a short state the pointer still means it */
const MOUSE_REACH_PX = 6;
const TOUCH_REACH_PX = 16;

const useStyles = makeStyles()((theme) => ({
  root: {
    // Into the empty rim below the scrubber's track
    marginTop: theme.spacing(-0.75),
    position: "relative",
  },
  strip: {
    cursor: "pointer",
    paddingBlock: 2,
    // A finger needs more
    "@media (pointer: coarse)": { paddingBlock: 5 },
  },
  canvas: {
    display: "block",
    width: "100%",
    height: STRIP_HEIGHT,
    borderRadius: 1,
    backgroundColor: theme.palette.action.hover,
  },
}));

type Seek = (time: Time) => void;

function StateStrip({
  path,
  name,
  samples: { byPath, start, end },
  onSeek,
}: {
  path: StateTransitionPath;
  name: string;
  samples: StateSamples;
  onSeek: Seek;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { formatTime } = useAppTimeFormat();
  const { width = 0, ref: sizeRef } = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<StateSegment>();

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
    canvas.height = Math.round(STRIP_HEIGHT * devicePixelRatio);
    ctx.scale(devicePixelRatio, devicePixelRatio);
    for (const { left, width: segmentWidth, segment } of drawn) {
      // Over the long one before it, whose color can be translucent
      ctx.clearRect(left, 0, segmentWidth, STRIP_HEIGHT);
      ctx.fillStyle = segment.color;
      ctx.fillRect(left, 0, segmentWidth, STRIP_HEIGHT);
    }
  }, [drawn, width]);

  const at = (event: React.PointerEvent | React.MouseEvent, reachPx: number) =>
    segmentAt(drawn, event.clientX - event.currentTarget.getBoundingClientRect().left, reachPx);
  const pointerType = useRef("mouse");

  return (
    <Tooltip
      followCursor
      placement="top"
      title={
        hovered && (
          <>
            <Typography variant="caption">{name}</Typography>
            <Typography variant="subtitle2">{hovered.label}</Typography>
            <Typography variant="caption">
              {formatTime(add(start, fromSec(Math.max(0, hovered.start))))} ·{" "}
              {(hovered.end - hovered.start).toFixed(2)} s
            </Typography>
          </>
        )
      }
    >
      <div
        ref={sizeRef}
        className={classes.strip}
        role="img"
        aria-label={name}
        data-testid="state-strip"
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
        }}
        onPointerMove={(event) => {
          setHovered(at(event, MOUSE_REACH_PX));
        }}
        onPointerLeave={() => {
          setHovered(undefined);
        }}
        onClick={(event) => {
          const reach = pointerType.current === "touch" ? TOUCH_REACH_PX : MOUSE_REACH_PX;
          const segment = at(event, reach);
          if (segment) {
            onSeek(add(start, fromSec(Math.max(0, segment.start))));
          }
        }}
      >
        <canvas ref={canvasRef} className={classes.canvas} />
      </div>
    </Tooltip>
  );
}

type StripsProps = { paths: readonly StateTransitionPath[]; onSeek: Seek };

function StripList({
  paths,
  onSeek,
  samples,
}: StripsProps & { samples: StateSamples }): React.JSX.Element {
  const { classes } = useStyles();
  const postBroadcast = usePostBroadcast();
  const seek = (time: Time) => {
    onSeek(time);
    postBroadcast({ type: "seek", time });
  };
  return (
    <div className={classes.root}>
      {paths.map((path, index) => (
        <StateStrip
          key={index}
          path={path}
          name={stateTransitionPathDisplayName(path, index)}
          samples={samples}
          onSeek={seek}
        />
      ))}
    </div>
  );
}

const usePathValues = (paths: readonly StateTransitionPath[]) =>
  useShallowMemo([...new Set(paths.map(({ value }) => value))]);

function RecordedStrips({ paths, onSeek }: StripsProps): React.JSX.Element | undefined {
  const values = usePathValues(paths);
  const topics = useMemo(
    () => [...new Set(values.map((value) => parseMessagePath(value)?.topicName ?? ""))],
    [values],
  );
  const [byPath] = useDecodedMessageRange(topics, values, values);
  const start = useMessagePipeline(selectStartTime);
  const end = useMessagePipeline(selectEndTime);
  const samples = useMemo(
    () => (byPath && start && end ? { byPath, start, end } : undefined),
    [byPath, end, start],
  );
  return samples && <StripList paths={paths} onSeek={onSeek} samples={samples} />;
}

function LiveStrips({ paths, onSeek }: StripsProps): React.JSX.Element | undefined {
  const samples = useLiveStateSamples(usePathValues(paths));
  return samples && <StripList paths={paths} onSeek={onSeek} samples={samples} />;
}

/** One thin strip per pinned state below the scrubber. A click goes to the start of a state. */
export function StateStrips(props: StripsProps): React.JSX.Element | undefined {
  const isLive = useMessagePipeline(selectHasLiveHistory);
  const playerId = useMessagePipeline(selectPlayerId);
  const hasStarted = useMessagePipeline(selectStartTime) != undefined;
  if (!hasStarted) {
    return undefined;
  }
  return isLive ? (
    <LiveStrips key={playerId} {...props} />
  ) : (
    <RecordedStrips key={playerId} {...props} />
  );
}
