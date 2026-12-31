// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { fromNanoSec } from "@foxglove/rostime";
import i18next from "i18next";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLongPress } from "@digitalis/hooks";
import { LayoutActions } from "@digitalis/suite";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import {
  OverlayToolGroup,
  useIsShorterThan,
} from "@digitalis/suite-base/components/OverlayToolbar";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import {
  PanelContextMenu,
  type PanelContextMenuItem,
} from "@digitalis/suite-base/components/PanelContextMenu";
import { PANEL_FLOATING_TOOLBAR_HEIGHT } from "@digitalis/suite-base/components/PanelToolbar/constants";
import {
  toContextMenuItems,
  usePanelMenuItems,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import PublishGoalIcon from "@digitalis/suite-base/components/PublishGoalIcon";
import PublishPointIcon from "@digitalis/suite-base/components/PublishPointIcon";
import PublishPoseEstimateIcon from "@digitalis/suite-base/components/PublishPoseEstimateIcon";
import { usePanelMousePresence } from "@digitalis/suite-base/hooks/usePanelMousePresence";
import { HUD } from "@digitalis/suite-base/panels/ThreeDeeRender/HUD";
import {
  IconButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Tooltip,
} from "@digitalis/suite-base/ui";
import { formatTime } from "@digitalis/suite-base/util/formatTime";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";
import { formatTimeRaw, isAbsoluteTime } from "@digitalis/suite-base/util/time";
import { useTheme } from "@digitalis/theme";
import { RouteIcon } from "@digitalis/theme/src/icons";

import { FrameAdjustOverlay } from "./FrameAdjustOverlay";
import { FrameMeasureOverlay } from "./FrameMeasureOverlay";
import { InteractionContextMenu, Interactions, SelectionObject } from "./Interactions";
import { HoverTooltip } from "./Interactions/HoverTooltip";
import { detailRows } from "./Interactions/detailRows";
import type { DetailRow, HoverEntityInfo } from "./Interactions/types";
import { MeasurePanel } from "./MeasurePanel";
import type { PickedRenderable } from "./Picker";
import { PixelReadout } from "./PixelReadout";
import type { Renderable } from "./Renderable";
import type { Renderer } from "./Renderer";
import { useRenderer, useRendererEvent } from "./RendererContext";
import classes from "./RendererOverlay.module.css";
import { Stats } from "./Stats";
import { IMAGE_BUTTONS, MeasureIcon, THREE_DEE_BUTTONS } from "./buttons";
import { positionMenuItems } from "./positionMenuItems";
import type { FrameHandles } from "./renderables/FrameHandles";
import type { ImagePixel } from "./renderables/ImageMode/types";
import { PublishClickType } from "./renderables/PublishClickTool";
import { DecayScan } from "./renderables/pointClouds/DecayScan";
import { THREE_DEE_SHORTCUTS } from "./shortcuts";
import { InterfaceMode } from "./types";

const PublishClickIcons: Record<PublishClickType, React.ReactNode> = {
  pose: <PublishGoalIcon fontSize="small" />,
  point: <PublishPointIcon fontSize="small" />,
  pose_estimate: <PublishPoseEstimateIcon fontSize="small" />,
};

type Props = {
  addPanel: LayoutActions["addPanel"];
  canPublish: boolean;
  canvas: HTMLCanvasElement | null;
  enableStats: boolean;
  /** Show object details on hover; toggled with a shortcut */
  hoverInspector: boolean;
  interfaceMode: InterfaceMode;
  measureActive: boolean;
  onChangePublishClickType: (_: PublishClickType) => void;
  onClickMeasure: () => void;
  onClickPublish: () => void;
  onShowTopicSettings: ((topic: string) => void) | undefined;
  onTogglePerspective: () => void;
  perspective: boolean;
  publishActive: boolean;
  publishClickType: PublishClickType;
  timezone: string | undefined;
};

function hoverEntityId(pickedRenderable: PickedRenderable): string {
  if (pickedRenderable.renderable instanceof DecayScan) {
    return pickedRenderable.renderable.topic ?? ""; // its name also tells the scan
  }
  const entityId = (pickedRenderable.renderable.userData as { entityId?: string }).entityId;
  if (entityId != undefined) {
    return entityId;
  }
  const name = pickedRenderable.renderable.name;
  if (name.length === 0) {
    return `object-${pickedRenderable.instanceIndex ?? 0}`;
  }
  return name;
}

/** The values of the picked point or part, for objects that have several */
function partRowsOf(
  { renderable, instanceIndex, object }: PickedRenderable,
  timezone: string | undefined,
): DetailRow[] | undefined {
  const details =
    instanceIndex != undefined
      ? renderable.instanceDetails(instanceIndex)
      : object && renderable.objectDetails(object);
  return details && detailRows(details, timezone, { isLoading: true });
}

/** When the scan that a picked point belongs to was measured, and its age at `currentTime` */
function scanCaptionOf(
  { renderable, instanceIndex }: PickedRenderable,
  currentTime: bigint | undefined,
  timezone: string | undefined,
): string | undefined {
  const { messageTime } = renderable.userData as Partial<typeof renderable.userData>;
  // Maps often come without a time
  if (instanceIndex == undefined || messageTime == undefined || messageTime === 0n) {
    return undefined;
  }
  const stamp = fromNanoSec(messageTime);
  const time = isAbsoluteTime(stamp) ? formatTime(stamp, timezone) : formatTimeRaw(stamp);
  return currentTime == undefined
    ? time
    : i18next.t("threeDee:scanTime", {
        time,
        age: (Number(currentTime - messageTime) / 1e9).toFixed(2),
      });
}

const NO_ENTITIES: HoverEntityInfo[] = [];

/** How long the cursor stays on a scan before its message is read from the recording again */
const LOAD_HOVERED_AFTER_MS = 120;

/** How long the tooltip stays over nothing, so that it doesn't flicker between the points of a cloud */
const HOVER_GAP_MS = 400;

/**
 * Owns the hover state, so pointer moves re-render only the tooltip and not the whole overlay.
 * While nothing is hovered, the cursor position is kept in a ref without rendering at all.
 */
function RendererHoverTooltip({
  canvas,
  timezone,
}: {
  canvas: HTMLCanvasElement | null;
  timezone: string | undefined;
}): React.JSX.Element {
  const renderer = useRenderer();
  const [entities, setEntities] = useState(NO_ENTITIES);
  const [position, setPosition] = useState({ clientX: 0, clientY: 0 });
  const latestPosition = useRef(position);
  const hasEntities = entities.length > 0;
  const hovered = useRef<PickedRenderable[]>([]);
  /** The objects whose missing values are about to be read */
  const loading = useRef<{ renderables: Renderable[]; timer: ReturnType<typeof setTimeout> }>(
    undefined,
  );

  /** Runs while nothing is under the cursor, until the tooltip hides */
  const gapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const hide = useCallback(() => {
    clearTimeout(gapTimer.current);
    gapTimer.current = undefined;
    hovered.current = [];
    setEntities(NO_ENTITIES);
  }, []);
  useRendererEvent("hoverEnded", hide);

  useEffect(() => {
    // Hovered objects belong to the previous renderer
    hide();
    return () => {
      clearTimeout(gapTimer.current);
      clearTimeout(loading.current?.timer);
      loading.current = undefined;
    };
  }, [hide, renderer]);

  // Follow the cursor at full frame rate, but only while there is a tooltip to move
  useRendererEvent(
    "hoverMoved",
    useCallback(
      (cursorCoords) => {
        const rect = canvas?.getBoundingClientRect();
        if (rect) {
          latestPosition.current = {
            clientX: rect.left + cursorCoords.x,
            clientY: rect.top + cursorCoords.y,
          };
          if (hasEntities) {
            setPosition(latestPosition.current);
          }
        }
      },
      [canvas, hasEntities],
    ),
  );

  const showHovered = useCallback(() => {
    const infos: HoverEntityInfo[] = [];
    for (const picked of hovered.current) {
      const { topic } = picked.renderable;
      const rows =
        partRowsOf(picked, timezone) ?? detailRows(picked.renderable.details(), timezone);

      // Avoid showing tooltips for non-user-facing objects when hovering empty space.
      // If a renderable has no associated topic and no metadata, it doesn't provide useful info.
      if (topic == undefined && rows.length === 0) {
        continue;
      }

      infos.push({
        topic,
        entityId: hoverEntityId(picked),
        caption: scanCaptionOf(picked, renderer?.currentTime, timezone),
        rows,
      });
    }
    if (infos.length === 0) {
      gapTimer.current ??= setTimeout(hide, HOVER_GAP_MS);
      return;
    }
    clearTimeout(gapTimer.current);
    gapTimer.current = undefined;
    setEntities(infos);
    setPosition(latestPosition.current);
  }, [hide, renderer, timezone]);

  useRendererEvent(
    "renderableHovered",
    useCallback(
      (selections) => {
        hovered.current = selections;
        showHovered();
        const renderables = selections.map(({ renderable }) => renderable);
        const waiting = loading.current?.renderables;
        if (
          waiting?.length === renderables.length &&
          waiting.every((renderable, index) => renderable === renderables[index])
        ) {
          return;
        }
        clearTimeout(loading.current?.timer);
        loading.current = {
          renderables,
          // Not for every scan the cursor passes over
          timer: setTimeout(() => {
            loading.current = undefined;
            for (const renderable of renderables) {
              void renderable.loadDetails()?.then(() => {
                if (hovered.current.some((picked) => picked.renderable === renderable)) {
                  showHovered();
                }
              });
            }
          }, LOAD_HOVERED_AFTER_MS),
        };
      },
      [showHovered],
    ),
  );

  return <HoverTooltip entities={entities} position={position} canvas={canvas} />;
}

/**
 * Provides DOM overlay elements on top of the 3D scene (e.g. stats, debug GUI).
 *
 * Memoized: the panel re-renders on every frame, and the overlay's toolbars and hover tooltip
 * (buttons and tooltips) change only with their own props and renderer events.
 */
export const RendererOverlay = memo(function RendererOverlay(
  props: Readonly<Props>,
): React.JSX.Element {
  const { t } = useTranslation("threeDee");
  const { t: tButtons } = useTranslation("panelButtons");
  const { t: tMenu } = useTranslation("panelContextMenu");
  const [clickedPosition, setClickedPosition] = useState<{
    clientX: number;
    clientY: number;
  }>({
    clientX: 0,
    clientY: 0,
  });
  const [selectedRenderables, setSelectedRenderables] = useState<PickedRenderable[]>([]);
  const [selectedRenderable, setSelectedRenderable] = useState<PickedRenderable | undefined>(
    undefined,
  );
  const [inspecting, setInspecting] = useState(false);
  const [readPixel, setReadPixel] = useState<ImagePixel>();
  const stopReadingPixel = useCallback(() => {
    setReadPixel(undefined);
  }, []);
  const renderer = useRenderer();
  // The fixed frame appears once transforms arrive; the overlay re-renders only when that changes
  const [hasFixedFrame, setHasFixedFrame] = useState(renderer?.fixedFrameId != undefined);
  useEffect(() => {
    setHasFixedFrame(renderer?.fixedFrameId != undefined);
  }, [renderer]);
  useRendererEvent(
    "endFrame",
    useCallback((_currentTime: bigint, frameRenderer: Renderer) => {
      setHasFixedFrame(frameRenderer.fixedFrameId != undefined);
    }, []),
  );

  useEffect(() => {
    // Selections refer to objects owned by the previous renderer.
    setSelectedRenderables([]);
    setSelectedRenderable(undefined);
    setReadPixel(undefined);
  }, [renderer]);

  // Toggle object selection mode on/off in the renderer
  useEffect(() => {
    if (renderer) {
      renderer.setPickingEnabled(inspecting);
    }
  }, [inspecting, renderer]);

  useRendererEvent(
    "renderablesClicked",
    useCallback(
      (selections, cursorCoords) => {
        const rect = props.canvas?.getBoundingClientRect();
        if (rect) {
          setClickedPosition({
            clientX: rect.left + cursorCoords.x,
            clientY: rect.top + cursorCoords.y,
          });
        }
        setSelectedRenderables(selections);
        setSelectedRenderable(selections.length === 1 ? selections[0] : undefined);
      },
      [props.canvas],
    ),
  );

  // The renderer moves the selection to the object that replaces the selected one, e.g. on a seek
  useRendererEvent(
    "selectedRenderable",
    useCallback((selection: PickedRenderable | undefined) => {
      if (selection) {
        setSelectedRenderable(selection);
      }
    }, []),
  );

  const [framePicking, setFramePicking] = useState(false);
  const stopFramePicking = useCallback(() => {
    setFramePicking(false);
  }, []);
  const [adjustingFrames, setAdjustingFrames] = useState(false);
  const stopAdjustingFrames = useCallback(() => {
    setAdjustingFrames(false);
  }, []);
  // Point measuring, publishing, frame picking and adjusting all take over clicks; only one at a time
  useEffect(() => {
    if (props.measureActive || props.publishActive) {
      setFramePicking(false);
      setAdjustingFrames(false);
    }
  }, [props.measureActive, props.publishActive]);

  const [showResetViewButton, setShowResetViewButton] = useState(renderer?.canResetView() ?? false);
  useRendererEvent(
    "resetViewChanged",
    useCallback(() => {
      setShowResetViewButton(renderer?.canResetView() ?? false);
    }, [renderer]),
  );
  const onResetView = useCallback(() => {
    renderer?.resetView();
  }, [renderer]);

  const stats = props.enableStats ? (
    <div
      id="stats"
      style={{
        position: "absolute",
        top: `calc(10px + ${PANEL_FLOATING_TOOLBAR_HEIGHT})`,
        left: "10px",
      }}
    >
      <Stats />
    </div>
  ) : undefined;

  const [detailsVersion, setDetailsVersion] = useState(0);
  // Once a single renderable is selected, convert it to the SelectionObject
  // format to populate the object inspection dialog (<Interactions>)
  const selectedObject = useMemo<SelectionObject | undefined>(
    () =>
      selectedRenderable
        ? {
            object: {
              pose: selectedRenderable.renderable.pose,
              interactionData: {
                topic: selectedRenderable.renderable.topic,
                highlighted: true,
                originalMessage: selectedRenderable.renderable.details(),
                instanceRows: partRowsOf(selectedRenderable, props.timezone),
                // Without the age, which would stand still during playback
                caption: scanCaptionOf(selectedRenderable, undefined, props.timezone),
              },
            },
            instanceIndex: selectedRenderable.instanceIndex,
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- details can come later
    [props.timezone, renderer, selectedRenderable, detailsVersion],
  );
  useEffect(() => {
    void selectedRenderable?.renderable.loadDetails()?.then(() => {
      setDetailsVersion((version) => version + 1);
    });
  }, [selectedRenderable]);

  // Inform the Renderer when a renderable is selected
  useEffect(() => {
    renderer?.setSelectedRenderable(selectedRenderable);
  }, [renderer, selectedRenderable]);

  const publishClickButtonRef = useRef<HTMLButtonElement>(null);
  const [publishMenuExpanded, setPublishMenuExpanded] = useState(false);
  const selectedPublishClickIcon = PublishClickIcons[props.publishClickType];

  const onLongPressPublish = useCallback(() => {
    setPublishMenuExpanded(true);
  }, []);
  const longPressPublishEvent = useLongPress(onLongPressPublish);

  const theme = useTheme();
  const publishTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.publish);
  const perspectiveTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.perspective);
  const zoomToDataTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.zoomToData);
  const measureTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.measure);
  const measureFramesTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.measureFrames);
  const adjustFramesTitle = usePanelButtonTitle(THREE_DEE_BUTTONS.adjustFrames);
  const resetViewTitle = usePanelButtonTitle(IMAGE_BUTTONS.resetView);
  const publishLabel = props.publishActive ? t("clickToCancel") : publishTitle;
  const perspectiveLabel = t(props.perspective ? "switchTo2DCamera" : "switchTo3DCamera");
  const perspectiveKey = shortcutLabel(THREE_DEE_SHORTCUTS, "3d.togglePerspective");
  const ResetViewIcon = IMAGE_BUTTONS.resetView.icon;
  const PerspectiveIcon = THREE_DEE_BUTTONS.perspective.icon;
  const ZoomToDataIcon = THREE_DEE_BUTTONS.zoomToData.icon;
  const AdjustFramesIcon = THREE_DEE_BUTTONS.adjustFrames.icon;
  const MeasureFramesIcon = THREE_DEE_BUTTONS.measureFrames.icon;

  // Publish control is only available if the canPublish prop is true and we have a fixed frame in the renderer
  const showPublishControl = props.interfaceMode === "3d" && props.canPublish && hasFixedFrame;
  const publishControls = showPublishControl && (
    <>
      <Tooltip placement="left" title={publishLabel}>
        <IconButton
          {...longPressPublishEvent}
          className={classes.iconButton}
          size="small"
          aria-pressed={props.publishActive}
          ref={publishClickButtonRef}
          onClick={props.onClickPublish}
          aria-label={publishTitle}
          data-testid="publish-button"
        >
          {selectedPublishClickIcon}
          <div
            style={{
              borderBottom: "6px solid currentColor",
              borderRight: "6px solid transparent",
              bottom: 0,
              left: 0,
              height: 0,
              width: 0,
              margin: theme.spacing(0.25),
              position: "absolute",
            }}
          />
        </IconButton>
      </Tooltip>
      <Menu
        id="publish-menu"
        anchorEl={publishClickButtonRef.current}
        anchorOrigin={{ vertical: "top", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        open={publishMenuExpanded}
        onClose={() => {
          setPublishMenuExpanded(false);
        }}
        slotProps={{ list: { dense: true } }}
      >
        <MenuItem
          selected={props.publishClickType === "pose_estimate"}
          onClick={() => {
            props.onChangePublishClickType("pose_estimate");
            setPublishMenuExpanded(false);
          }}
        >
          <ListItemIcon>{PublishClickIcons.pose_estimate}</ListItemIcon>
          <ListItemText disableTypography>Publish pose estimate</ListItemText>
        </MenuItem>
        <MenuItem
          selected={props.publishClickType === "pose"}
          onClick={() => {
            props.onChangePublishClickType("pose");
            setPublishMenuExpanded(false);
          }}
        >
          <ListItemIcon>{PublishClickIcons.pose}</ListItemIcon>
          <ListItemText disableTypography>Publish pose</ListItemText>
        </MenuItem>
        <MenuItem
          selected={props.publishClickType === "point"}
          onClick={() => {
            props.onChangePublishClickType("point");
            setPublishMenuExpanded(false);
          }}
        >
          <ListItemIcon>{PublishClickIcons.point}</ListItemIcon>
          <ListItemText disableTypography>Publish point</ListItemText>
        </MenuItem>
      </Menu>
    </>
  );

  // The image's actions, reached by right-click and the More menu, which touch opens too
  const getMenuItems = useCallback(
    () => (props.interfaceMode === "image" ? (renderer?.getMenuItems() ?? []) : []),
    [props.interfaceMode, renderer],
  );
  usePanelMenuItems(getMenuItems, props.canvas ?? undefined);
  const getContextMenuItems = useCallback(
    (press: ContextPress): PanelContextMenuItem[] => {
      if (renderer == undefined || press.target !== props.canvas) {
        return [];
      }
      if (props.interfaceMode === "image") {
        const items = toContextMenuItems(getMenuItems(), (button) =>
          tButtons(`${button.id}.title`),
        );
        const rect = press.target.getBoundingClientRect();
        const pixel = renderer
          .getImageMode()
          ?.pixelAt({ x: press.clientX - rect.left, y: press.clientY - rect.top });
        if (pixel) {
          items.push({
            type: "item",
            label: tMenu("readPixel"),
            onclick: () => {
              setReadPixel(pixel);
            },
          });
        }
        return items;
      }
      // A finger that rests on a frame's handle is about to drag it
      const handles = renderer.sceneExtensions.get("foxglove.FrameHandles") as
        | FrameHandles
        | undefined;
      if (handles?.isPressed() === true) {
        return [];
      }
      // A long press picks what the publish tool publishes
      return props.publishActive ? [] : positionMenuItems(renderer, press, tMenu);
    },
    [
      getMenuItems,
      props.canvas,
      props.interfaceMode,
      props.publishActive,
      renderer,
      tButtons,
      tMenu,
    ],
  );

  // The placement shares the canvas height with the toolbar below it
  const placementHeight = useIsShorterThan(props.canvas, 640) ? undefined : 400;
  // Below this canvas height the measuring buttons fold into one, so the column fits.
  const foldMeasureTools = useIsShorterThan(props.canvas, 340);

  const mousePresenceRef = useRef<HTMLDivElement>(null);
  const mousePresent = usePanelMousePresence(mousePresenceRef);

  return (
    <>
      <PanelContextMenu getItems={getContextMenuItems} />
      <div ref={mousePresenceRef} className={classes.root}>
        {
          // Only show on hover for image panel
          (props.interfaceMode === "3d" || mousePresent) && (
            <Interactions
              addPanel={props.addPanel}
              inspecting={inspecting}
              onShowTopicSettings={props.onShowTopicSettings}
              selectedObject={selectedObject}
              selectedRenderable={selectedRenderable}
              placementHeight={placementHeight}
              onToggleInspecting={() => {
                setInspecting((old) => !old);
              }}
              timezone={props.timezone}
              toolbarItems={
                props.interfaceMode === "image" ? (
                  <Tooltip placement="left" title={resetViewTitle}>
                    <span>
                      <IconButton
                        data-testid="reset-view"
                        aria-label={resetViewTitle}
                        className={classes.iconButton}
                        size="small"
                        disabled={!showResetViewButton}
                        onClick={onResetView}
                      >
                        <ResetViewIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                ) : (
                  <>
                    <Tooltip placement="left" title={zoomToDataTitle}>
                      <IconButton
                        aria-label={zoomToDataTitle}
                        className={classes.iconButton}
                        size="small"
                        onClick={() => renderer?.zoomToData()}
                      >
                        <ZoomToDataIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip
                      placement="left"
                      describeChild
                      title={
                        <>
                          {perspectiveLabel}{" "}
                          {perspectiveKey != undefined && (
                            <kbd className={classes.kbd}>{perspectiveKey}</kbd>
                          )}
                        </>
                      }
                    >
                      <IconButton
                        className={classes.iconButton}
                        size="small"
                        aria-pressed={props.perspective}
                        aria-label={perspectiveTitle}
                        onClick={props.onTogglePerspective}
                      >
                        <PerspectiveIcon />
                      </IconButton>
                    </Tooltip>
                    <OverlayToolGroup
                      collapsed={foldMeasureTools}
                      label={measureTitle}
                      icon={
                        framePicking ? (
                          <RouteIcon fontSize="small" />
                        ) : (
                          <MeasureIcon filled={props.measureActive} />
                        )
                      }
                      active={props.measureActive || framePicking}
                    >
                      <Tooltip
                        placement="left"
                        title={props.measureActive ? t("stopMeasuring") : measureTitle}
                      >
                        <IconButton
                          data-testid="measure-button"
                          aria-label={measureTitle}
                          className={classes.iconButton}
                          size="small"
                          aria-pressed={props.measureActive}
                          onClick={props.onClickMeasure}
                        >
                          <MeasureIcon filled={props.measureActive} />
                        </IconButton>
                      </Tooltip>

                      <Tooltip
                        placement="left"
                        title={framePicking ? t("stopMeasuringFrames") : measureFramesTitle}
                      >
                        <IconButton
                          data-testid="measure-frames-button"
                          aria-label={measureFramesTitle}
                          className={classes.iconButton}
                          size="small"
                          aria-pressed={framePicking}
                          onClick={() => {
                            if (!framePicking && props.measureActive) {
                              props.onClickMeasure();
                            }
                            if (!framePicking && props.publishActive) {
                              props.onClickPublish();
                            }
                            setAdjustingFrames(false);
                            setFramePicking(!framePicking);
                          }}
                        >
                          {framePicking ? (
                            <RouteIcon fontSize="small" />
                          ) : (
                            <MeasureFramesIcon fontSize="small" />
                          )}
                        </IconButton>
                      </Tooltip>
                    </OverlayToolGroup>
                    <Tooltip
                      placement="left"
                      title={adjustingFrames ? t("stopAdjustingFrames") : adjustFramesTitle}
                    >
                      <IconButton
                        data-testid="adjust-frames-button"
                        aria-label={adjustFramesTitle}
                        className={classes.iconButton}
                        size="small"
                        aria-pressed={adjustingFrames}
                        onClick={() => {
                          if (!adjustingFrames && props.measureActive) {
                            props.onClickMeasure();
                          }
                          if (!adjustingFrames && props.publishActive) {
                            props.onClickPublish();
                          }
                          setFramePicking(false);
                          setAdjustingFrames(!adjustingFrames);
                        }}
                      >
                        <AdjustFramesIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>

                    {publishControls}
                  </>
                )
              }
            />
          )
        }
      </div>
      {selectedRenderables.length > 1 && !selectedObject && (
        <InteractionContextMenu
          onClose={() => {
            setSelectedRenderables([]);
          }}
          clickedPosition={clickedPosition}
          clickedObjects={selectedRenderables}
          selectObject={(selection) => {
            setSelectedRenderables([]);
            setSelectedRenderable(selection);
          }}
        />
      )}
      {props.interfaceMode === "3d" && props.measureActive && renderer && (
        <MeasurePanel renderer={renderer} />
      )}
      {props.interfaceMode === "3d" && renderer && (
        <div
          className={classes.frameMeasure}
          style={props.measureActive ? { left: 296 } : undefined}
        >
          <FrameMeasureOverlay
            renderer={renderer}
            picking={framePicking}
            onStopPicking={stopFramePicking}
          />
          {adjustingFrames && (
            <FrameAdjustOverlay renderer={renderer} onClose={stopAdjustingFrames} />
          )}
        </div>
      )}
      {readPixel && renderer && (
        <PixelReadout renderer={renderer} pixel={readPixel} onClose={stopReadingPixel} />
      )}
      <HUD renderer={renderer} />
      {props.hoverInspector && (
        <RendererHoverTooltip canvas={props.canvas} timezone={props.timezone} />
      )}
      {stats}
    </>
  );
});
