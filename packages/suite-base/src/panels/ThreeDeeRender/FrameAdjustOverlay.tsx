// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";

import { FrameAdjustCard } from "./FrameAdjustCard";
import type { Renderer } from "./Renderer";
import { useRendererEvent } from "./RendererContext";
import type { FrameAdjustment, FrameAxes } from "./renderables/FrameAxes";
import type { FrameHandles } from "./renderables/FrameHandles";
import { DEFAULT_ADJUST_STEP } from "./settingsNodes/global";
import { isThreeDeeShortcut } from "./shortcuts";
import { AdjustStep, FrameOffset, RotationConvention } from "./transforms/transformOffsets";

/** A tap this close to a frame's origin selects it without hitting its axes */
const TAP_RADIUS = 24;
/** Finding the frame below the cursor reads back from the GPU */
const HOVER_PICK_INTERVAL_MS = 50;

/**
 * A frame that stands out has longer arrows and its name elsewhere, maybe no longer under the cursor.
 * It stays so within this distance (CSS pixels), or it would flicker.
 */
const HOVER_STAY_RADIUS = 30;
/** A click this close to where the hovered frame was looked up picks what stands out */
const HOVER_SAME_PLACE = 3;

type State = {
  adjustment: FrameAdjustment | undefined;
  showOriginal: boolean;
  canUndo: boolean;
  step: AdjustStep;
  convention: RotationConvention;
};

/** Frames with a parent, which are the ones that can be moved */
function movableFrames(renderer: Renderer): string[] {
  return [...renderer.transformTree.frames().values()]
    .filter((frame) => frame.parent() != undefined)
    .map((frame) => frame.id)
    .sort();
}

function readState(renderer: Renderer, frameAxes: FrameAxes, frameId: string | undefined): State {
  return {
    adjustment: frameId == undefined ? undefined : frameAxes.adjustment(frameId),
    showOriginal: frameAxes.isShowingOriginal(),
    canUndo: frameAxes.canUndoAdjustment(),
    step: renderer.config.scene.transforms?.adjustStep ?? DEFAULT_ADJUST_STEP,
    convention: frameAxes.rotationConvention(),
  };
}

/**
 * Moves and rotates frames in the scene: a tap on a frame's axes or label shows handles on it, and
 * the card names the frame, shows its offset and takes exact values.
 */
export function FrameAdjustOverlay({
  renderer,
  onClose,
}: {
  renderer: Renderer;
  onClose: () => void;
}): React.JSX.Element | undefined {
  // By id; type-only imports keep the scene extensions out of this module
  const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes | undefined;
  const handles = renderer.sceneExtensions.get("foxglove.FrameHandles") as FrameHandles | undefined;
  const [frames, setFrames] = useState(() => movableFrames(renderer));
  const [frameId, setFrameId] = useState<string | undefined>();
  const [state, setState] = useState(() => frameAxes && readState(renderer, frameAxes, frameId));
  /** The last tapped frame, when it has no parent and can't be moved */
  const [rootFrame, setRootFrame] = useState<string | undefined>();
  const latestTap = useRef(0);

  const update = useCallback(() => {
    const next = frameAxes && readState(renderer, frameAxes, frameId);
    setState((previous) => (_.isEqual(previous, next) ? previous : next));
  }, [frameAxes, frameId, renderer]);
  useEffect(update, [update]);
  useRendererEvent("endFrame", update, renderer);
  useRendererEvent(
    "transformTreeUpdated",
    useCallback(() => {
      const next = movableFrames(renderer);
      setFrames((previous) => (_.isEqual(previous, next) ? previous : next));
    }, [renderer]),
    renderer,
  );

  useEffect(() => {
    handles?.setFrame(frameId);
  }, [frameId, handles]);

  useEffect(() => {
    if (!frameAxes || !handles) {
      return;
    }
    // Clicks pick frames, not objects. A selected object would hide the others from picking.
    renderer.framePicking = true;
    renderer.setSelectedRenderable(undefined);
    let isOpen = true;
    const frameAt = async (cursor: THREE.Vector2) => {
      const position = cursor.clone();
      const object = await renderer.pickObject(position).catch(() => undefined);
      return frameAxes.frameIdOf(object) ?? frameAxes.frameNear(position, TAP_RADIUS);
    };
    /** The frame that stands out, and where the cursor was last seen over it and last looked at */
    let hovered: { frame: string; over: THREE.Vector2; at: THREE.Vector2 } | undefined;
    const staysHovered = (cursor: THREE.Vector2) =>
      hovered != undefined && cursor.distanceTo(hovered.over) < HOVER_STAY_RADIUS;
    const pick = (cursor: THREE.Vector2, pointedOut?: string) => {
      const tap = ++latestTap.current;
      void Promise.resolve(pointedOut ?? frameAt(cursor)).then((picked) => {
        if (!isOpen || tap !== latestTap.current || picked == undefined) {
          return;
        }
        const isMovable = frameAxes.adjustment(picked) != undefined;
        setRootFrame(isMovable ? undefined : picked);
        if (isMovable) {
          setFrameId(picked);
        }
      });
    };
    const onClick = (cursor: THREE.Vector2) => {
      const pointedOut =
        hovered && cursor.distanceTo(hovered.at) < HOVER_SAME_PLACE ? hovered.frame : undefined;
      pick(cursor, pointedOut);
    };
    let latestHover = 0;
    const findHovered = _.throttle((cursor: THREE.Vector2) => {
      const hover = ++latestHover;
      // The input reuses its vector, which moves on until the frame is found
      const at = cursor.clone();
      void frameAt(cursor).then((frame) => {
        if (!isOpen || hover !== latestHover) {
          return;
        }
        if (hovered && frame == undefined && staysHovered(at)) {
          hovered.at = at;
          return;
        }
        const isMovable = frame != undefined && frameAxes.adjustment(frame) != undefined;
        hovered = isMovable ? { frame, over: at, at } : undefined;
        handles.setHoveredFrame(hovered?.frame);
      });
    }, HOVER_PICK_INTERVAL_MS);
    const clearHovered = () => {
      findHovered.cancel();
      latestHover++;
      hovered = undefined;
      handles.setHoveredFrame(undefined);
    };
    const onMove = (
      cursor: THREE.Vector2,
      _world: THREE.Vector3 | undefined,
      event: MouseEvent,
    ) => {
      const isTouch = "pointerType" in event && event.pointerType === "touch";
      // With a button down the camera or a handle is moving
      if (isTouch || event.buttons !== 0) {
        clearHovered();
      } else {
        findHovered(cursor);
      }
    };
    const canvas = renderer.gl.domElement;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && isThreeDeeShortcut("3d.finishMeasurement", event)) {
        onClose();
      }
    };
    // A tap on a handle picks what lies below it
    handles.start(pick);
    renderer.input.on("click", onClick);
    renderer.input.on("mousemove", onMove);
    canvas.addEventListener("pointerleave", clearHovered);
    renderer.ownerWindow.addEventListener("keydown", onKeyDown);
    return () => {
      isOpen = false;
      renderer.framePicking = false;
      clearHovered();
      handles.stop();
      renderer.input.off("mousemove", onMove);
      canvas.removeEventListener("pointerleave", clearHovered);
      renderer.input.off("click", onClick);
      renderer.ownerWindow.removeEventListener("keydown", onKeyDown);
    };
  }, [frameAxes, handles, onClose, renderer]);

  if (!frameAxes || !state) {
    return undefined;
  }
  return (
    <FrameAdjustCard
      {...state}
      frames={frames}
      frame={frameId}
      rootFrame={rootFrame}
      onFrameChange={(frame) => {
        // Also over a tap that is still looking for its frame
        latestTap.current++;
        setRootFrame(undefined);
        setFrameId(frame);
      }}
      onOffsetChange={(offset: FrameOffset | undefined) => {
        if (frameId == undefined) {
          return;
        }
        // A frame attached in the layout keeps its parent; Reset puts it at the parent's origin
        const parent = state.adjustment?.offset?.parent;
        frameAxes.adjustFrame(
          frameId,
          parent == undefined ? offset : { xyz: [0, 0, 0], rpy: [0, 0, 0], ...offset, parent },
          // Reset; typed digits join one step
          { isNewStep: offset == undefined ? true : undefined },
        );
        // Before the next frame is drawn: another field may be edited until then
        update();
      }}
      onShowOriginalChange={(change) => {
        frameAxes.setShowOriginal(change);
      }}
      onStepChange={(value) => {
        frameAxes.handleSettingsAction({
          action: "update",
          payload: { path: ["transforms", "settings", "adjustStep"], input: "select", value },
        });
        update();
      }}
      onUndo={() => {
        frameAxes.undoAdjustment();
      }}
      onClose={onClose}
    />
  );
}
