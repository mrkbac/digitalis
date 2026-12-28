// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Button, Typography, alpha } from "@mui/material";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useDeepMemo } from "@digitalis/hooks";
import Log from "@digitalis/log";
import { Immutable, SettingsTreeAction, Topic } from "@digitalis/suite";
import {
  PanelContextMenu,
  PanelContextMenuItem,
} from "@digitalis/suite-base/components/PanelContextMenu";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import {
  PanelMenuItem,
  toContextMenuItems,
  usePanelMenuItems,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import {
  makeTrackpadScrollDetector,
  wheelZoomRatio,
} from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { copyPng, downloadPng } from "@digitalis/suite-base/panels/shared/imageExport";
import { addTopicsDrop } from "@digitalis/suite-base/panels/shared/pathDrop";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import { fontMonospace } from "@digitalis/theme";

import { GridRenderer } from "./GridRenderer";
import { annotationTopicNames, tileAnnotationTopics } from "./annotations";
import { CAMERA_GRID_BUTTONS } from "./buttons";
import { autoColumns, fittedTracks, imageKind, imageTopicNames } from "./layout";
import { addAllTopics, buildSettingsTree, settingsReducer } from "./settings";
import { CAMERA_GRID_SHORTCUTS } from "./shortcuts";
import { CameraGridConfig, DEFAULT_CONFIG, TileConfig } from "./types";

const log = Log.getLogger(__filename);

const DEFAULT_ASPECT = 4 / 3;
/** Space between tiles in CSS pixels, where their outlines meet as one divider line. */
const TILE_GAP_PX = 1;

/** Zoom per +/- key press, and pan per arrow key press in CSS pixels. */
const KEY_ZOOM_FACTOR = 1.25;
const KEY_PAN_PX = 40;
/** Pointer travel before a press pans instead of being a click, so click jitter keeps the default view. */
const DRAG_THRESHOLD_PX = 3;
const KEY_PAN_DIRECTIONS: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const useStyles = makeStyles()((theme) => ({
  root: {
    width: "100%",
    height: "100%",
    overflow: "hidden",
    outline: "none",
    backgroundColor: theme.palette.background.default,
  },
  grid: {
    display: "grid",
    width: "100%",
    height: "100%",
    gap: TILE_GAP_PX,
    // Cells fitted to their images leave the spare space around the grid, not between tiles
    justifyContent: "center",
    alignContent: "center",
  },
  tile: {
    position: "relative",
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: theme.palette.background.default,
    // Outlines of neighbouring tiles meet in the 1px gap as a single divider line.
    outline: `1px solid ${theme.palette.divider}`,
    cursor: "zoom-in",
    // Drawn over the canvas: an inset outline would be under it
    "&:focus-visible::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      border: `2px solid ${theme.palette.primary.main}`,
      pointerEvents: "none",
    },
  },
  maximized: {
    cursor: "zoom-out",
  },
  canvas: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
  },
  label: {
    position: "absolute",
    top: 4,
    left: 4,
    maxWidth: "calc(100% - 8px)",
    display: "flex",
    gap: theme.spacing(1),
    padding: theme.spacing(0.25, 0.75),
    borderRadius: theme.shape.borderRadius,
    // Dark enough for the topic colors to stay readable over a white image
    backgroundColor: "rgba(0, 0, 0, 0.75)",
    color: "#fff",
    fontSize: theme.typography.caption.fontSize,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    pointerEvents: "none",
    "&[hidden]": { display: "none" },
  },
  // A long topic name gives way to the times after it
  topic: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  timestamp: {
    flexShrink: 0,
    fontFamily: fontMonospace,
    opacity: 0.8,
  },
  status: {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing(1),
    textAlign: "center",
    color: theme.palette.text.secondary,
    // Invisible on an empty tile; dims a frame left under an error so the text stays legible.
    backgroundColor: alpha(theme.palette.background.default, 0.75),
    fontSize: theme.typography.caption.fontSize,
    pointerEvents: "none",
    "&[hidden]": { display: "none" },
  },
  empty: {
    height: "100%",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing(1),
    padding: theme.spacing(2),
    textAlign: "center",
  },
}));

type TileProps = {
  tile: TileConfig;
  renderer: GridRenderer;
  showLabels: boolean;
  showTimestamps: boolean;
  showTimeDifferences: boolean;
  maximized: boolean;
  onToggleMaximize: (topic: string) => void;
  /** Called on any press, so the context menu knows which tile it is for. */
  onPress: (topic: string) => void;
};

export function Tile({
  tile,
  renderer,
  showLabels,
  showTimestamps,
  showTimeDifferences,
  maximized,
  onToggleMaximize,
  onPress,
}: TileProps): React.JSX.Element {
  const { classes, cx } = useStyles();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tileElementRef = useRef<HTMLDivElement>(null);
  const timestampRef = useRef<HTMLSpanElement>(null);
  const timeDifferenceRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef(tile);
  tileRef.current = tile;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const timestamp = timestampRef.current;
    const timeDifference = timeDifferenceRef.current;
    const status = statusRef.current;
    if (!canvas || !timestamp || !timeDifference || !status) {
      return;
    }
    renderer.attach(tile.topic, { canvas, timestamp, timeDifference, status }, tileRef.current);
    return () => {
      renderer.detach(tile.topic);
    };
  }, [renderer, tile.topic]);

  useEffect(() => {
    renderer.setTileConfig(tile);
  }, [renderer, tile]);

  // React's wheel listener is passive, so it can't stop the page from scrolling.
  useEffect(() => {
    const element = tileElementRef.current;
    if (!element) {
      return;
    }
    // Same as the Image panel: two-finger trackpad scroll pans; pinch (Ctrl+wheel) and mouse
    // wheels zoom at the cursor.
    const isTrackpadPan = makeTrackpadScrollDetector();
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (isTrackpadPan(event)) {
        renderer.panBy(tile.topic, -event.deltaX, -event.deltaY);
      } else {
        renderer.zoomAt(tile.topic, wheelZoomRatio(event), event.offsetX, event.offsetY);
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
    };
  }, [renderer, tile.topic]);

  const dragRef = useRef<{ x: number; y: number; moved: boolean } | undefined>(undefined);

  // Double-click or Enter first resets a zoomed tile, then maximizes it.
  const resetOrMaximize = () => {
    if (!renderer.resetView(tile.topic)) {
      onToggleMaximize(tile.topic);
    }
  };

  return (
    <div
      ref={tileElementRef}
      className={cx(classes.tile, { [classes.maximized]: maximized })}
      role="button"
      tabIndex={0}
      aria-label={tile.topic}
      aria-pressed={maximized}
      aria-keyshortcuts="Enter + - ArrowLeft ArrowRight ArrowUp ArrowDown"
      onDoubleClick={resetOrMaximize}
      onKeyDown={(event) => {
        const element = event.currentTarget;
        const centerX = element.clientWidth / 2;
        const centerY = element.clientHeight / 2;
        switch (findShortcut(CAMERA_GRID_SHORTCUTS, event)?.id) {
          case "cameraGrid.resetOrMaximize":
            resetOrMaximize();
            break;
          case "cameraGrid.zoomIn":
            renderer.zoomAt(tile.topic, KEY_ZOOM_FACTOR, centerX, centerY);
            break;
          // In the default view, minus and arrows do nothing here: leave them to the playback shortcuts
          case "cameraGrid.zoomOut":
            if (!renderer.hasModifiedView(tile.topic)) {
              return;
            }
            renderer.zoomAt(tile.topic, 1 / KEY_ZOOM_FACTOR, centerX, centerY);
            break;
          case "cameraGrid.pan": {
            if (!renderer.hasModifiedView(tile.topic)) {
              return;
            }
            // Arrows move the view, so the image moves the other way
            const [dx, dy] = KEY_PAN_DIRECTIONS[event.key] ?? [0, 0];
            renderer.panBy(tile.topic, -dx * KEY_PAN_PX, -dy * KEY_PAN_PX);
            break;
          }
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
      onFocus={() => {
        onPress(tile.topic);
      }}
      onPointerDown={(event) => {
        onPress(tile.topic);
        if (event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = { x: event.clientX, y: event.clientY, moved: false };
        }
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        const dx = event.clientX - (drag?.x ?? 0);
        const dy = event.clientY - (drag?.y ?? 0);
        if (drag && (drag.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX)) {
          drag.moved = true;
          renderer.panBy(tile.topic, dx, dy);
          drag.x = event.clientX;
          drag.y = event.clientY;
        }
      }}
      onPointerUp={() => {
        dragRef.current = undefined;
      }}
      onPointerCancel={() => {
        dragRef.current = undefined;
      }}
    >
      <canvas ref={canvasRef} className={classes.canvas} />
      <div ref={statusRef} className={classes.status} />
      <div
        className={classes.label}
        hidden={!showLabels && !showTimestamps && !showTimeDifferences}
      >
        {showLabels && <TopicName name={tile.topic} onDark className={classes.topic} />}
        <span ref={timestampRef} className={classes.timestamp} hidden={!showTimestamps} />
        <span ref={timeDifferenceRef} className={classes.timestamp} hidden={!showTimeDifferences} />
      </div>
    </div>
  );
}

export function CameraGrid({
  context,
}: {
  context: BuiltinPanelExtensionContext;
}): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("cameraGrid");
  const { t: tButtons } = useTranslation("panelButtons");
  const [config, setConfig] = useState<CameraGridConfig>(() => ({
    ...DEFAULT_CONFIG,
    ...(context.initialState as Partial<CameraGridConfig> | undefined),
  }));
  const [topics, setTopics] = useState<Immutable<Topic[]>>();
  const [maximizedTopic, setMaximizedTopic] = useState<string>();
  const [aspectVersion, bumpAspectVersion] = useReducer((n: number) => n + 1, 0);
  const [renderer] = useState(
    () => new GridRenderer(bumpAspectVersion, t("waitingForImages"), t("timeReference")),
  );

  const imageTopics = useMemo(() => imageTopicNames(topics), [topics]);
  // "Add all" skips raw images: they can saturate the connection. They can still be added one by one.
  const addAllTopicNames = useMemo(() => imageTopicNames(topics, { includeRaw: false }), [topics]);
  const annotationTopics = useMemo(() => annotationTopicNames(topics), [topics]);
  const visibleTiles = useMemo(() => config.tiles.filter((tile) => tile.visible), [config.tiles]);
  // Per tile: its image topic, then its annotation topics. Deep-memoized so unrelated config
  // changes (rotation, labels) don't resubscribe.
  const subscribedTiles = useDeepMemo(
    visibleTiles.map((tile) => [tile.topic, ...tileAnnotationTopics(tile, annotationTopics)]),
  );
  // Video decoding needs every frame since the last keyframe, so only still images are sampled.
  const videoTopicNames = useDeepMemo(
    (topics ?? [])
      .filter((topic) => imageKind(topic.schemaName) === "video")
      .map((topic) => topic.name),
  );

  useEffect(() => {
    return () => {
      renderer.dispose();
    };
  }, [renderer]);

  useLayoutEffect(() => {
    context.onRender = (renderState, done) => {
      setTopics(renderState.topics);
      if (renderState.didSeek === true) {
        renderer.seek();
      }
      if (renderState.currentFrame) {
        renderer.setFrame(renderState.currentFrame);
      }
      // Decoding is asynchronous and drops stale frames, so it never holds up playback.
      done();
    };
    context.watch("topics");
    context.watch("currentFrame");
    context.watch("didSeek");
    return () => {
      context.onRender = undefined;
    };
  }, [context, renderer]);

  useEffect(() => {
    const annotationsByTile = new Map(
      subscribedTiles.map(([topic = "", ...annotations]) => [topic, annotations]),
    );
    const subscribed = [...annotationsByTile.keys()];
    const videoTopics = new Set(videoTopicNames);
    renderer.setTopics(subscribed, annotationsByTile);
    // Annotations are small and unsampled, so syncing can find the one stamped like the image.
    const annotations = new Set([...annotationsByTile.values()].flat());
    context.subscribe([
      ...subscribed.map((topic) =>
        videoTopics.has(topic)
          ? { topic }
          : { topic, sampling: { mode: "latest-per-render-tick" as const } },
      ),
      ...[...annotations].map((topic) => ({ topic })),
    ]);
  }, [context, renderer, subscribedTiles, videoTopicNames]);

  useEffect(() => {
    renderer.setOptions({ linkZoom: config.linkZoom, syncAnnotations: config.syncAnnotations });
  }, [renderer, config.linkZoom, config.syncAnnotations]);

  useEffect(() => {
    context.saveState(config);
  }, [context, config]);

  // Drop image topics from the topic list to add a tile for each, or show a hidden one again
  useEffect(() => {
    context.unstable_setMessagePathDropConfig(
      addTopicsDrop(
        (item) => item.rootSchemaName != undefined && imageKind(item.rootSchemaName) != undefined,
        (dropped) => {
          setConfig((prev) => {
            const added = addAllTopics(prev, dropped);
            return {
              ...added,
              tiles: added.tiles.map((tile) =>
                dropped.includes(tile.topic) ? { ...tile, visible: true } : tile,
              ),
            };
          });
        },
      ),
    );
  }, [context]);

  const actionHandler = useCallback(
    (action: SettingsTreeAction) => {
      setConfig((prev) => settingsReducer(prev, action, addAllTopicNames, annotationTopics));
    },
    [addAllTopicNames, annotationTopics],
  );

  useEffect(() => {
    context.updatePanelSettingsEditor({
      actionHandler,
      nodes: buildSettingsTree(config, imageTopics, annotationTopics, t),
    });
  }, [context, actionHandler, config, imageTopics, annotationTopics, t]);

  const maximizedTile = visibleTiles.find((tile) => tile.topic === maximizedTopic);
  const shownTiles = useMemo(
    () => (maximizedTile ? [maximizedTile] : visibleTiles),
    [maximizedTile, visibleTiles],
  );

  const { width = 0, height = 0, ref: gridRef } = useElementSize<HTMLDivElement>();

  const aspect = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator -- recompute when the renderer reports new image sizes
    void aspectVersion;
    const aspects = shownTiles.flatMap((tile) => {
      const value = renderer.aspect(tile.topic);
      if (value == undefined) {
        return [];
      }
      return [tile.rotation === 90 || tile.rotation === 270 ? 1 / value : value];
    });
    return aspects.length > 0
      ? aspects.reduce((sum, value) => sum + value, 0) / aspects.length
      : DEFAULT_ASPECT;
  }, [aspectVersion, renderer, shownTiles]);

  const columns = Math.max(
    1,
    Math.min(
      shownTiles.length,
      config.columns ?? autoColumns(shownTiles.length, width, height, aspect),
    ),
  );
  const rows = Math.ceil(shownTiles.length / columns);
  // A maximized tile keeps the whole panel to pan its zoomed image in, and a Fill tile wants the
  // whole cell to crop into.
  const tracks =
    maximizedTile || shownTiles.some((tile) => tile.fit === "fill")
      ? undefined
      : fittedTracks(shownTiles.length, columns, width, height, aspect, TILE_GAP_PX);

  const toggleMaximize = useCallback((topic: string) => {
    setMaximizedTopic((current) => (current === topic ? undefined : topic));
  }, []);

  const pressedTopicRef = useRef<string | undefined>(undefined);
  const [pressedTopic, setPressedTopicState] = useState<string>();
  const setPressedTopic = useCallback((topic: string) => {
    pressedTopicRef.current = topic;
    setPressedTopicState(topic);
  }, []);

  // While this panel is focused, steps go by the camera pressed last, or the first one
  const stepTopic = (shownTiles.find((tile) => tile.topic === pressedTopic) ?? shownTiles[0])
    ?.topic;
  useEffect(() => {
    context.unstable_setStepTopic?.(stepTopic);
  }, [context, stepTopic]);

  // One camera shown alone has nothing to compare to: the hidden ones keep an old image
  const showTimeDifferences = config.showTimeDifferences && shownTiles.length > 1;
  useEffect(() => {
    renderer.setTimeReference(showTimeDifferences ? stepTopic : undefined);
  }, [renderer, showTimeDifferences, stepTopic]);

  const imageMenuItems = useCallback(
    (topic: string | undefined): PanelMenuItem[] => {
      const disabled = topic == undefined || renderer.aspect(topic) == undefined;
      const run = (action: (png: Promise<Blob>, fileName: string) => Promise<void>) => () => {
        const exported = topic != undefined ? renderer.exportImage(topic) : undefined;
        if (exported) {
          action(exported.png, exported.fileName).catch((error: unknown) => {
            log.error(error);
          });
        }
      };
      return [
        { button: CAMERA_GRID_BUTTONS.downloadImage, disabled, onClick: run(downloadPng) },
        { button: CAMERA_GRID_BUTTONS.copyImage, disabled, onClick: run(copyPng) },
      ];
    },
    [renderer],
  );

  // Right-click acts on the camera under the cursor
  const getContextMenuItems = useCallback(
    (): PanelContextMenuItem[] =>
      toContextMenuItems(imageMenuItems(pressedTopicRef.current), (button) =>
        tButtons(`${button.id}.title`),
      ),
    [imageMenuItems, tButtons],
  );

  // The More menu, which touch reaches, acts on the camera shown alone, else the last one pressed
  const getPanelMenuItems = useCallback(
    () => imageMenuItems(shownTiles.length === 1 ? shownTiles[0]?.topic : pressedTopicRef.current),
    [imageMenuItems, shownTiles],
  );
  usePanelMenuItems(getPanelMenuItems, context.panelElement);

  if (visibleTiles.length === 0) {
    return (
      <div className={classes.root}>
        <div className={classes.empty}>
          {config.tiles.length > 0 ? (
            <Typography color="textSecondary">{t("allCamerasHidden")}</Typography>
          ) : imageTopics.length > 0 ? (
            <>
              <Typography color="textSecondary">{t("emptyIntro")}</Typography>
              {addAllTopicNames.length > 0 ? (
                <Button
                  variant="contained"
                  onClick={() => {
                    setConfig((prev) => addAllTopics(prev, addAllTopicNames));
                  }}
                >
                  {t("addAllImageTopicsCount", { count: addAllTopicNames.length })}
                </Button>
              ) : (
                <Typography color="textSecondary">{t("onlyRawImageTopics")}</Typography>
              )}
            </>
          ) : (
            <Typography color="textSecondary">{t("waitingForImageTopics")}</Typography>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={classes.root}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (findShortcut(CAMERA_GRID_SHORTCUTS, event)?.id === "cameraGrid.restore") {
          setMaximizedTopic(undefined);
        }
      }}
    >
      <div
        ref={gridRef}
        className={classes.grid}
        style={{
          gridTemplateColumns: `repeat(${columns}, ${tracks ? `${tracks.columnWidth}px` : "minmax(0, 1fr)"})`,
          gridTemplateRows: `repeat(${rows}, ${tracks ? `${tracks.rowHeight}px` : "minmax(0, 1fr)"})`,
        }}
      >
        {shownTiles.map((tile) => (
          <Tile
            key={tile.topic}
            tile={tile}
            renderer={renderer}
            showLabels={config.showLabels}
            showTimestamps={config.showTimestamps}
            showTimeDifferences={showTimeDifferences}
            maximized={maximizedTile != undefined}
            onToggleMaximize={toggleMaximize}
            onPress={setPressedTopic}
          />
        ))}
      </div>
      <PanelContextMenu getItems={getContextMenuItems} />
    </div>
  );
}
