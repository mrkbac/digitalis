// SPDX-License-Identifier: MPL-2.0

import { fromNanoSec } from "@foxglove/rostime";
import { ButtonBase, Typography } from "@mui/material";
import * as _ from "lodash-es";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type * as THREE from "three";
import { makeStyles } from "tss-react/mui";

import { formatSeconds } from "@digitalis/suite-base/panels/TopicHealth/health";
import { formatTime } from "@digitalis/suite-base/util/formatTime";
import { formatTimeRaw, isAbsoluteTime } from "@digitalis/suite-base/util/time";
import { fontMonospace, fontWeight } from "@digitalis/theme";

import type { PickedRenderable } from "../Picker";
import { useRenderer, useRendererEvent } from "../RendererContext";
import {
  changeOf,
  findSameLink,
  lookupOf,
  lookupOfPart,
  Placement,
  PlacementGap,
  PlacementLink,
  poseToMeasured,
  tracePlacement,
} from "../placement";
import { UrdfRenderable } from "../renderables/Urdfs";
import { VoxelGridRenderable } from "../renderables/VoxelGrids";
import { DecayPointRing } from "../renderables/pointClouds/DecayPointRing";
import { CoordinateFrame, Time } from "../transforms";
import {
  DEFAULT_MEASURE_CONVENTION,
  formatNumber,
  formatRotation,
  Pose,
} from "../transforms/frameMeasurement";
import { convertEulerDegrees } from "../transforms/transformOffsets";

/** A moving frame whose transform is held for longer than this is off by 1 m at 10 m/s */
const LATE_AFTER_NS = 100_000_000n;

/** Playback that stood still for this long (wall time) starts a new comparison when it moves on */
const REST_MS = 250;

/** Steps forward are played, too, but faster than this (wall time) */
const MAX_STEP_MS = 1000;

const useStyles = makeStyles()((theme) => ({
  root: { display: "flex", flexDirection: "column", gap: theme.spacing(0.75) },
  pose: {
    display: "grid",
    gridTemplateColumns: "auto repeat(3, 1fr)",
    columnGap: theme.spacing(1),
    fontFamily: fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    textAlign: "right",
    whiteSpace: "nowrap",
  },
  changed: { color: theme.palette.primary.main, fontWeight: fontWeight.strong },
  axis: { color: theme.palette.text.secondary },
  frame: {
    display: "flex",
    alignItems: "baseline",
    gap: theme.spacing(0.75),
    overflowWrap: "anywhere",
  },
  tag: { color: theme.palette.text.secondary, whiteSpace: "nowrap" },
  link: {
    display: "block",
    width: `calc(100% - ${theme.spacing(0.5)})`,
    textAlign: "left",
    borderLeft: `2px solid ${theme.palette.divider}`,
    marginLeft: theme.spacing(0.5),
    padding: theme.spacing(0.25, 0, 0.25, 1),
    "&:hover": { backgroundColor: theme.palette.action.hover },
  },
  gap: {
    borderLeft: `2px dashed ${theme.palette.divider}`,
    marginLeft: theme.spacing(0.5),
    padding: theme.spacing(0.25, 0, 0.25, 1),
  },
  source: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    color: theme.palette.text.secondary,
  },
  late: { color: theme.palette.warning.main },
  error: { color: theme.palette.error.main },
  bar: {
    position: "relative",
    flex: 1,
    height: 2,
    margin: theme.spacing(0, 0.5),
    backgroundColor: theme.palette.text.disabled,
  },
  mark: {
    position: "absolute",
    top: -3,
    width: 8,
    height: 8,
    marginLeft: -4,
    borderRadius: "50%",
    backgroundColor: theme.palette.primary.main,
  },
  details: {
    marginLeft: theme.spacing(0.5),
    padding: theme.spacing(0.25, 0, 0.5, 1),
    borderLeft: `2px solid ${theme.palette.primary.main}`,
  },
}));

type Placed = {
  placement: Placement;
  messageTime?: Time;
  note?: "origin" | "gone";
  /** Shows one point of the object */
  isPoint: boolean;
};

type State =
  /** `before` is what was shown before the last step */
  | (Placed & { before?: Placed })
  | { reason: "placementReplaced" | "placementNotTransformed" | "placementNotDrawn" };

/** Whether `object` is in the tree below `ancestor`, or in a scene */
function isWithin(object: THREE.Object3D, ancestor?: THREE.Object3D): boolean {
  let node = object;
  while (node !== ancestor && node.parent) {
    node = node.parent;
  }
  return ancestor ? node === ancestor : (node as Partial<THREE.Scene>).isScene === true;
}

function isVisible(object: THREE.Object3D): boolean {
  let isAllVisible = object.visible;
  object.traverseAncestors((ancestor) => {
    isAllVisible &&= ancestor.visible;
  });
  return isAllVisible;
}

/** Whether anything of `renderable` is visible: labels and oversized grids are hidden on their own */
function hasVisiblePart(renderable: THREE.Object3D): boolean {
  let hasPart = false;
  renderable.traverseVisible((node) => {
    // Outlines are children of their mesh
    // An object without children has nothing to draw yet, e.g. while its model loads
    hasPart ||= node !== renderable && (node.children.length === 0 || "geometry" in node);
  });
  return hasPart;
}

/** Why no lookup placed the selected object in this frame */
function reasonOf(renderable: THREE.Object3D, object: THREE.Object3D) {
  // Seeks and updates may put new objects in place of the old ones
  if (!isWithin(object, renderable) || !isWithin(renderable)) {
    return "placementReplaced";
  }
  // Images and their annotations are drawn in image coordinates
  if (!isVisible(object)) {
    return "placementNotDrawn";
  }
  // Only the parts of a robot are placed, and the selected one is unknown once it was loaded again
  return renderable instanceof UrdfRenderable ? "placementReplaced" : "placementNotTransformed";
}

/** Whether both are the way between the same frames at different times */
function isComparable({ lookup: a }: Placement, { lookup: b }: Placement): boolean {
  return (
    a.dstTime !== b.dstTime &&
    a.srcFrameId === b.srcFrameId &&
    a.renderFrameId === b.renderFrameId &&
    a.fixedFrameId === b.fixedFrameId
  );
}

/** The object's placement in the frame just drawn, traced anew after every frame */
function usePlacement(selection: PickedRenderable | undefined): State | undefined {
  const renderer = useRenderer();
  const [state, setState] = useState<State | undefined>();
  const history = useRef<{ last?: Placed; before?: Placed; startedAt: number; movedAt: number }>({
    startedAt: 0,
    movedAt: 0,
  });
  const renderable = selection?.renderable;
  const instanceIndex = selection?.instanceIndex;
  const name = selection?.name;
  // Parts of a robot model are placed on their own
  const object = selection?.object ?? renderable;

  // The same object in a new renderable, e.g. after a seek, keeps its numbers until the next frame
  const identity = name ?? renderable;
  useEffect(() => {
    setState(undefined);
    history.current = { startedAt: 0, movedAt: 0 };
  }, [identity, renderer]);

  // Another part of the same object was picked. After a seek the renderable is another one, too.
  const picked = useRef({ renderable, object, instanceIndex });
  useEffect(() => {
    const last = picked.current;
    picked.current = { renderable, object, instanceIndex };
    if (
      last.renderable === renderable &&
      (last.object !== object || last.instanceIndex !== instanceIndex)
    ) {
      history.current = { startedAt: 0, movedAt: 0 };
    }
  }, [instanceIndex, object, renderable]);

  useEffect(() => {
    if (object && renderable) {
      renderer?.inspectPlacement(object, renderable);
    }
    return () => {
      renderer?.inspectPlacement();
    };
  }, [object, renderable, renderer]);

  useRendererEvent(
    "endFrame",
    useCallback(() => {
      if (!object || !renderable || !renderer) {
        return;
      }
      const current = renderer.getSelectedRenderable();
      if (
        current?.renderable !== renderable &&
        current?.name != undefined &&
        current.name === name
      ) {
        return; // The selection moved on to a new renderable in this frame
      }
      if (name != undefined && renderable.name !== name) {
        setState({ reason: "placementReplaced" });
        return;
      }
      // Updates may replace the meshes within a renderable
      const lookup = lookupOf(object) ?? lookupOf(renderable);
      const part = renderable.partPose(instanceIndex);
      const note = typeof part === "string" ? part : undefined;
      if (!lookup) {
        setState({ reason: reasonOf(renderable, object) });
        return;
      }
      const next: Placed = {
        placement: tracePlacement(
          renderer.transformTree,
          typeof part === "object" ? lookupOfPart(lookup, part) : lookup,
          (...sample) => renderer.isStaticSample(...sample),
        ),
        note,
        isPoint: renderable.pickableInstances && instanceIndex != undefined && note == undefined,
        messageTime: (renderable.userData as Partial<typeof renderable.userData>).messageTime,
      };
      if (next.placement.drawn && !hasVisiblePart(renderable)) {
        setState({ reason: "placementNotDrawn" });
        return;
      }
      const { last } = history.current;
      let { before, startedAt, movedAt } = history.current;
      const { dstTime } = next.placement.lookup;
      if (last?.placement.lookup.dstTime !== dstTime) {
        const now = performance.now();
        if (now - movedAt >= REST_MS) {
          before = last;
          startedAt = now;
        } else if (now - startedAt > MAX_STEP_MS) {
          before = undefined;
        }
        movedAt = last ? now : 0;
      }
      history.current = { last: next, before, startedAt, movedAt };
      const compared = {
        ...next,
        before: before && isComparable(before.placement, next.placement) ? before : undefined,
      };
      setState((previous) => (_.isEqual(previous, compared) ? previous : compared));
    }, [instanceIndex, name, object, renderable, renderer]),
  );
  return state;
}

function formatAge(nanoseconds: bigint): string {
  const ms = Number(nanoseconds) / 1e6;
  if (ms < 1) {
    return `${(ms * 1000).toFixed(0)} µs`;
  }
  return ms < 10 ? `${ms.toFixed(1)} ms` : formatSeconds(ms / 1000);
}

type ValueTexts = { position: string[]; angles?: string[] };

function Values({
  position,
  angles,
  before,
}: ValueTexts & {
  /** Values that differ from these are highlighted */
  before?: ValueTexts;
}): React.JSX.Element {
  const { classes } = useStyles();
  const classOf = (value: string, valueBefore: string | undefined) =>
    valueBefore != undefined && value !== valueBefore ? classes.changed : undefined;
  return (
    <span className={classes.pose}>
      <span className={classes.axis}>xyz</span>
      {position.map((value, i) => (
        <span key={i} className={classOf(value, before?.position[i])}>
          {value}
        </span>
      ))}
      {angles && (
        <>
          <span className={classes.axis}>rpy</span>
          {angles.map((value, i) => (
            <span key={i} className={classOf(value, before?.angles?.[i])}>
              {value}°
            </span>
          ))}
        </>
      )}
    </span>
  );
}

/** Leaves out the rotation where there is none, and for points, which have none to show */
function PoseValues({
  pose,
  before,
  isPoint,
}: {
  pose: Pose;
  before?: Pose;
  isPoint?: boolean;
}): React.JSX.Element {
  const isRotated = [pose, before].some(
    (each) => each != undefined && Math.abs(each.rotation[3]) !== 1,
  );
  const textsOf = ({ position, rotation }: Pose): ValueTexts => ({
    position: position.map((value) => formatNumber(value, 3)),
    angles:
      isRotated && isPoint !== true
        ? formatRotation(rotation, "degrees", DEFAULT_MEASURE_CONVENTION).values
        : undefined,
  });
  // Rounding alone may change the text
  const isChanged = before != undefined && changeOf(before, pose) != undefined;
  return <Values {...textsOf(pose)} before={isChanged ? textsOf(before) : undefined} />;
}

/** How far a pose moved and turned in the last step */
function ChangeText({ before, after }: { before: Pose; after: Pose }): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("threeDee");
  const change = changeOf(before, after);
  if (!change) {
    return <span>{t("placementUnchanged")}</span>;
  }
  return (
    <span className={classes.changed}>
      {t("placementChanged", {
        meters: formatNumber(change.meters, 3),
        degrees: formatNumber(change.degrees, 2),
      })}
    </span>
  );
}

/** What the last step changed about a link; nothing for static ones, which rarely do */
function LinkChange({
  link,
  before,
}: {
  link: PlacementLink;
  before: ReturnType<typeof findSameLink>;
}): React.JSX.Element | undefined {
  const { classes } = useStyles();
  const { t } = useTranslation("threeDee");
  if (before === "new" || (before && "gap" in before && before.gap === "missing")) {
    return <span className={classes.changed}>{t("placementNew")}</span>;
  }
  if (!before || "gap" in before) {
    return undefined; // The lookup didn't get that far, or didn't need the link
  }
  if (changeOf(before.pose, link.pose)) {
    return <ChangeText before={before.pose} after={link.pose} />;
  }
  if (link.isStatic) {
    return undefined;
  }
  const isSameSample =
    link.before?.time === before.before?.time && link.after?.time === before.after?.time;
  return <span>{t(isSameSample ? "placementSameSample" : "placementUnchanged")}</span>;
}

function LinkGap({
  gap,
  isNew,
}: {
  gap: PlacementGap["gap"];
  /** Before the last step there was a transform */
  isNew: boolean;
}): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("threeDee");
  const isMissing = gap === "missing";
  return (
    <Typography
      variant="caption"
      component="div"
      className={cx(classes.gap, isMissing ? classes.error : classes.tag)}
    >
      {t(isMissing ? "placementNoSample" : "placementNotLookedUp")}
      {isMissing && isNew && ` · ${t("placementNew")}`}
    </Typography>
  );
}

/** Which samples a link's transform comes from */
function LinkSource({ link, time }: { link: PlacementLink; time: Time }): React.JSX.Element {
  const { classes, cx } = useStyles();
  const { t } = useTranslation("threeDee");
  const { before, after } = link;
  if (link.isStatic) {
    return <span>{t("placementStatic")}</span>;
  }
  if (before && after) {
    const span = Number(after.time - before.time);
    if (span === 0) {
      return <span>{t("placementExact")}</span>;
    }
    return (
      <>
        <span>−{formatAge(time - before.time)}</span>
        <span className={classes.bar} role="img" aria-label={t("placementInterpolated")}>
          <span
            className={classes.mark}
            style={{ left: `${(Number(time - before.time) / span) * 100}%` }}
          />
        </span>
        <span>+{formatAge(after.time - time)}</span>
      </>
    );
  }
  const gap = before ? time - before.time : after!.time - time;
  return (
    <span className={cx({ [classes.late]: gap > LATE_AFTER_NS })}>
      {t(before ? "placementHeld" : "placementEarly", { age: formatAge(gap) })}
    </span>
  );
}

function LinkDetails({
  link,
  time,
  timezone,
}: {
  link: PlacementLink;
  time: Time;
  timezone: string | undefined;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("threeDee");
  const timeText = (nanoseconds: Time) => {
    const stamp = fromNanoSec(nanoseconds);
    return isAbsoluteTime(stamp) ? formatTime(stamp, timezone) : formatTimeRaw(stamp);
  };
  const { before, after, offset } = link;
  const isInterpolated = before != undefined && after != undefined && before.time !== after.time;
  const samples = isInterpolated
    ? [
        { label: t("placementSampleBefore"), sample: before },
        { label: t("placementSampleAfter"), sample: after },
      ]
    : [{ label: t("placementRecorded"), sample: (before ?? after)! }];
  return (
    <div className={classes.details}>
      <Typography variant="caption" component="div" color="textSecondary">
        {t("placementPoseOf", { child: link.child, parent: link.parent })}
        <br />
        {t("placementLookupTime")} {timeText(time)}
      </Typography>
      {samples.map(({ label, sample }) => (
        <Fragment key={label}>
          <Typography variant="caption" component="div" color="textSecondary">
            {label} {timeText(sample.time)}
          </Typography>
          {/* A single sample without an adjustment is what the link already shows */}
          {(isInterpolated || offset) && <PoseValues pose={sample.pose} />}
        </Fragment>
      ))}
      {offset && (
        <>
          <Typography variant="caption" component="div" color="textSecondary">
            {t("placementAdjustment")}
          </Typography>
          <Values
            position={offset.xyz.map((value) => formatNumber(value, 3))}
            angles={convertEulerDegrees(offset.rpy, "intrinsic", DEFAULT_MEASURE_CONVENTION).map(
              (value) => formatNumber(value, 2),
            )}
          />
        </>
      )}
    </div>
  );
}

function isIdentity({ position, rotation }: Pose): boolean {
  return position.every((value) => value === 0) && Math.abs(rotation[3]) === 1;
}

/** How the selected object got its position: every transform and recorded sample behind it */
export function PlacementDetails({
  selection,
  timezone,
}: {
  selection: PickedRenderable | undefined;
  timezone: string | undefined;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("threeDee");
  const state = usePlacement(selection);
  const object = selection?.renderable;
  const [expanded, setExpanded] = useState<string | undefined>();

  const empty = (
    key:
      | "placementSelectHelp"
      | "placementDecayHelp"
      | "placementReplaced"
      | "placementNotTransformed"
      | "placementNotDrawn",
  ) => (
    <Typography variant="body2" color="textDisabled">
      {t(key)}
    </Typography>
  );
  if (!object) {
    return empty("placementSelectHelp");
  }
  if (!state) {
    return <></>; // until the next frame
  }
  if ("reason" in state) {
    return empty(object instanceof DecayPointRing ? "placementDecayHelp" : state.reason);
  }

  const { lookup, drawn, legs, missing } = state.placement;
  const before = state.before?.placement;
  const { isPoint } = state;
  const { srcTime, dstTime, srcFrameId, renderFrameId, fixedFrameId } = lookup;
  const age = dstTime - srcTime;
  // Objects without a message, such as grids, have a placeholder time
  const messageAge =
    state.messageTime != undefined && state.messageTime > 0n ? dstTime - state.messageTime : 0n;
  const objectPose = poseToMeasured(lookup.pose);
  const step = before ? dstTime - before.lookup.dstTime : 0n;
  // The same number may be another point in the next message, and the origin is no point
  const isPoseComparable =
    !isPoint && state.before?.isPoint !== true && state.note === state.before?.note;
  const drawnBefore = isPoseComparable ? before?.drawn : undefined;

  const frame = (id: string) => (
    <Typography variant="body2" component="div" className={classes.frame}>
      <b>{CoordinateFrame.DisplayName(id)}</b>
      {id === fixedFrameId && <span className={classes.tag}>{t("placementFixedFrame")}</span>}
      {id === renderFrameId && <span className={classes.tag}>{t("placementDisplayFrame")}</span>}
    </Typography>
  );

  return (
    <div className={classes.root} data-testid="placement">
      {drawn ? (
        <div>
          <Typography variant="body2">
            {t("placementDrawnIn")} <b>{CoordinateFrame.DisplayName(renderFrameId)}</b>
          </Typography>
          <PoseValues pose={drawn} before={drawnBefore} isPoint={isPoint} />
        </div>
      ) : (
        <Typography variant="body2" role="status" className={classes.error}>
          {t("placementMissing")}
          {missing !== "" && `: ${missing}`}
        </Typography>
      )}
      {before && (
        <Typography variant="caption" color="textSecondary" data-testid="placement-step">
          {step < 0n
            ? t("placementSinceLater", { time: formatAge(-step) })
            : t("placementSinceEarlier", { time: formatAge(step) })}{" "}
          {drawn && drawnBefore && <ChangeText before={drawnBefore} after={drawn} />}
          {!drawn && before.drawn && t("placementPlacedBefore")}
          {drawn && !before.drawn && t("placementNotPlacedBefore")}
          {drawn && before.drawn && !isPoseComparable && t("placementOnlyTransforms")}
          {state.messageTime != undefined &&
            state.messageTime > 0n &&
            state.messageTime === state.before?.messageTime && <> {t("placementSameMessage")}</>}
        </Typography>
      )}
      <Typography variant="caption" color="textSecondary">
        {age === 0n
          ? t("placementAtPlaybackTime")
          : age > 0n
            ? t("placementAtMessageTime", { age: formatAge(age) })
            : t("placementAfterPlayback", { age: formatAge(-age) })}
        {age === 0n && messageAge > 0n && (
          <> {t("placementMessageAge", { age: formatAge(messageAge) })}</>
        )}
      </Typography>
      {isPoint && (
        <Typography variant="caption" color="textSecondary">
          {t(object instanceof VoxelGridRenderable ? "placementVoxel" : "placementInstance", {
            index: selection.instanceIndex,
          })}
        </Typography>
      )}
      {state.note && (
        <Typography variant="caption" color="textSecondary">
          {t(state.note === "origin" ? "placementOrigin" : "placementPartGone")}
        </Typography>
      )}
      <div>
        {!isIdentity(objectPose) && (
          <>
            <Typography variant="caption" color="textSecondary">
              {t("placementObjectPose")} {srcFrameId}
            </Typography>
            <PoseValues
              pose={objectPose}
              before={before && isPoseComparable ? poseToMeasured(before.lookup.pose) : undefined}
              isPoint={isPoint}
            />
          </>
        )}
        {frame(srcFrameId)}
        {legs.map((leg, legIndex) => (
          <Fragment key={legIndex}>
            {age !== 0n && (
              <Typography variant="caption" color="textSecondary">
                {t(leg.time === srcTime ? "placementLegMessage" : "placementLegPlayback")}
              </Typography>
            )}
            {leg.links.map((link) => {
              const key = `${legIndex}:${link.child}`;
              const linkBefore = before && findSameLink(before, leg, link);
              if ("gap" in link) {
                return (
                  <Fragment key={key}>
                    <LinkGap
                      gap={link.gap}
                      isNew={typeof linkBefore === "object" && "pose" in linkBefore}
                    />
                    {frame(link.isDown ? link.child : link.parent)}
                  </Fragment>
                );
              }
              const isExpanded = expanded === key;
              return (
                <Fragment key={key}>
                  <ButtonBase
                    className={classes.link}
                    aria-expanded={isExpanded}
                    aria-label={t("placementDetails", { child: link.child, parent: link.parent })}
                    onClick={() => {
                      setExpanded(isExpanded ? undefined : key);
                    }}
                  >
                    <PoseValues
                      pose={link.pose}
                      before={
                        typeof linkBefore === "object" && "pose" in linkBefore
                          ? linkBefore.pose
                          : undefined
                      }
                    />
                    <Typography variant="caption" component="div" className={classes.source}>
                      <LinkSource link={link} time={leg.time} />
                      {link.offset && (
                        <span className={classes.late}>{t("placementAdjusted")}</span>
                      )}
                      {link.isDown && <span>· {t("placementInverted")}</span>}
                    </Typography>
                    {before && (
                      <Typography variant="caption" component="div" color="textSecondary">
                        <LinkChange link={link} before={linkBefore} />
                      </Typography>
                    )}
                  </ButtonBase>
                  {isExpanded && <LinkDetails link={link} time={leg.time} timezone={timezone} />}
                  {frame(link.isDown ? link.child : link.parent)}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
