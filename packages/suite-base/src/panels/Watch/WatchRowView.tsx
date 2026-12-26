// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import { IconButton, Tooltip } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { useSeriesDrag } from "@digitalis/suite-base/panels/shared/useSeriesDrag";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

import { useStyles } from "./Watch.style";
import { HISTORY_SIZE, WatchStore, historyValues } from "./WatchStore";
import { WatchTree } from "./WatchTree";
import { WATCH_BUTTONS } from "./buttons";
import { Schema, pathsForEnter } from "./compile";
import { WatchRow } from "./config";
import { EnumNames, autoDecimals, formatAge, formatValue, isExpandable } from "./format";
import { WATCH_SHORTCUTS } from "./shortcuts";

export const DRAG_TYPE = "application/x-lichtblick-watch-row";
const FLASH_MS = 600;

/**
 * Called by the panel once per animation frame for rows whose value changed, and with "age"
 * when only the playback time moved on.
 */
export type Painters = Map<string, (what?: "all" | "age") => void>;

export type RowAction = "openInPlot" | "copy" | "edit" | "duplicate" | "remove";

type Props = {
  row: WatchRow;
  store: WatchStore;
  painters: Painters;
  enumNames: EnumNames | undefined;
  invalid: boolean;
  sparklines: boolean;
  flashChanges: boolean;
  showAge: boolean;
  staleAfterSec: number;
  isDropTarget: boolean;
  /** The path is being edited in place */
  editing: boolean;
  schema: Schema;
  /** Ends editing: the paths to put in place of the row (several with Shift+Enter), or undefined to cancel */
  onEditDone: (id: string, paths: string[] | undefined) => void;
  onAction: (action: RowAction, id: string) => void;
  /** Adds a field of the expanded value as its own row */
  onAddPath: (afterId: string, path: string, options: { shiftKey: boolean }) => void;
  onDragOverRow: (id: string) => void;
  onDropRow: (fromId: string, toId: string) => void;
};

/** Enter that confirms an IME composition, which must not submit a path. */
export function isCompositionEnter(event: React.KeyboardEvent): boolean {
  // Safari may report only keyCode 229 for it, with isComposing false
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** Edits a row's path in place; Enter and Shift+Enter work as in the add input. */
function PathEditor({
  initialPath,
  schema,
  onDone,
}: {
  initialPath: string;
  schema: Schema;
  onDone: (paths: string[] | undefined) => void;
}): React.JSX.Element {
  const { classes } = useStyles();
  const [path, setPathState] = useState(initialPath);
  // Picking a suggestion with Enter updates the path during that same key event
  const pathRef = useRef(initialPath);
  const setPath = useCallback((value: string) => {
    pathRef.current = value;
    setPathState(value);
  }, []);
  const finished = useRef(false);
  const finish = useCallback(
    (paths: string[] | undefined) => {
      if (!finished.current) {
        finished.current = true;
        onDone(paths);
      }
    },
    [onDone],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const input = containerRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  return (
    <div
      ref={containerRef}
      className={classes.nameEditor}
      onKeyDown={(event) => {
        if (findShortcut(WATCH_SHORTCUTS, event)?.id === "watch.cancelEdit") {
          finish(undefined);
        } else if (event.key === "Enter" && !isCompositionEnter(event)) {
          // A prevented Enter picked an autocomplete suggestion: it only fills the input, which
          // the pick blurred
          if (event.defaultPrevented) {
            (event.target as HTMLElement).focus();
            return;
          }
          const paths = pathsForEnter(pathRef.current, { shiftKey: event.shiftKey }, schema);
          if (paths) {
            event.preventDefault();
            finish(paths);
          }
        }
      }}
      onBlur={(event) => {
        // Clicking away keeps a changed path that Enter would accept; anything else cancels
        const container = event.currentTarget;
        if (container.contains(event.relatedTarget)) {
          return;
        }
        // Picking a suggestion blurs the input until the same Enter refocuses it
        setTimeout(() => {
          if (container.contains(document.activeElement)) {
            return;
          }
          const trimmed = pathRef.current.trim();
          finish(
            trimmed === initialPath
              ? undefined
              : pathsForEnter(trimmed, { shiftKey: false }, schema),
          );
        }, 0);
      }}
    >
      <MessagePathInput
        path={path}
        onChange={setPath}
        supportsMathModifiers
        supportsStreamModifiers
      />
    </div>
  );
}

/** CSS size of each sparkline canvas, kept by a ResizeObserver: reading it while painting would
 * force a layout per row right after the row's text changed */
type CanvasSize = { width: number; height: number };

/** Returns whether the canvas now shows a line; pass that back as `hasLine` for the next draw. */
function drawSparkline(
  canvas: HTMLCanvasElement,
  size: CanvasSize,
  values: readonly number[],
  { color, hasLine }: { color: string; hasLine: boolean },
): boolean {
  const dpr = window.devicePixelRatio;
  const width = Math.round(size.width * dpr);
  const height = Math.round(size.height * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  // Clearing an empty canvas still makes the browser composite it again: rows without a trend
  // (text values) would pay for it on every message
  if (values.length < 2 && !hasLine) {
    return false;
  }
  // Drawn by the CPU, like AutoSizingCanvas: far cheaper for a canvas this small
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return false;
  }
  ctx.clearRect(0, 0, width, height);
  if (values.length < 2) {
    return false;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const range = max === min ? 1 : max - min;
  const pad = dpr;
  const step = width / (HISTORY_SIZE - 1);
  const offset = width - (values.length - 1) * step; // newest value at the right edge
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = offset + i * step;
    // A flat line is drawn in the middle
    const y = max === min ? height / 2 : pad + (1 - (v - min) / range) * (height - 2 * pad);
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = dpr;
  ctx.stroke();
  return true;
}

/** Changes the text in place: a new text node has the browser style and lay out more than the text. */
function setText(element: HTMLElement, text: string): void {
  const { firstChild } = element;
  if (firstChild?.nodeType === Node.TEXT_NODE) {
    firstChild.nodeValue = text;
  } else {
    element.textContent = text;
  }
}

/** Sets a data attribute only if it changes: the browser styles the row again for every write. */
function setData(element: HTMLElement, name: string, value: string): void {
  if (element.dataset[name] !== value) {
    element.dataset[name] = value;
  }
}

/**
 * Fades the row's flash overlay out from the start. Only opacity is animated, so the browser fades
 * it without repainting the row. Values can change faster than a flash fades: restarting the one
 * animation keeps a row from piling up unfinished ones.
 */
function restartFlash(
  overlay: HTMLElement,
  animation: Animation | undefined,
): Animation | undefined {
  if (animation) {
    animation.currentTime = 0;
    animation.play();
    return animation;
  }
  // jsdom has no Web Animations
  if (typeof overlay.animate !== "function") {
    return undefined;
  }
  return overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: FLASH_MS,
    easing: "ease-out",
  });
}

export const WatchRowView = memo(function WatchRowViewInner({
  row,
  store,
  painters,
  enumNames,
  invalid,
  sparklines,
  flashChanges,
  showAge,
  staleAfterSec,
  isDropTarget,
  editing,
  schema,
  onEditDone,
  onAction,
  onAddPath,
  onDragOverRow,
  onDropRow,
}: Props): React.JSX.Element {
  const { t } = useTranslation("watch");
  const { classes, cx } = useStyles();
  const theme = useTheme();
  const actionButtons = [
    {
      action: "copy",
      Icon: WATCH_BUTTONS.copyValue.icon,
      title: usePanelButtonTitle(WATCH_BUTTONS.copyValue),
    },
    {
      action: "edit",
      Icon: WATCH_BUTTONS.editPath.icon,
      title: usePanelButtonTitle(WATCH_BUTTONS.editPath),
    },
    {
      action: "duplicate",
      Icon: WATCH_BUTTONS.duplicate.icon,
      title: usePanelButtonTitle(WATCH_BUTTONS.duplicate),
    },
    {
      action: "remove",
      Icon: WATCH_BUTTONS.remove.icon,
      title: usePanelButtonTitle(WATCH_BUTTONS.remove),
    },
  ] as const;
  const [expanded, setExpanded] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const sparkRef = useRef<HTMLCanvasElement>(null);
  const sparkHasLine = useRef(false);
  const sparkSize = useRef<CanvasSize | undefined>(undefined);
  const ageRef = useRef<HTMLSpanElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const flashAnimation = useRef<Animation | undefined>(undefined);
  // The expanded tree renders with React; it is only shown for the rows being inspected
  const [treeValue, setTreeValue] = useState<{ value: unknown; text: string }>();
  const hadValue = useRef(false);
  // Most decimals seen so far, so automatic precision doesn't change the text width
  const decimals = useRef(0);
  useLayoutEffect(() => {
    decimals.current = 0;
  }, [row.path]);

  const lineColor = theme.palette.primary.main;

  // Stale rows are marked even when the age column is hidden
  const paintAge = useCallback(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const ageEl = ageRef.current;
    const time = store.get(row.id)?.time;
    const now = store.now;
    if (time == undefined || now == undefined) {
      if (ageEl) {
        ageEl.textContent = "";
      }
      setData(root, "stale", "false");
      return;
    }
    const age = now - time;
    const text = formatAge(age);
    const stale = age > staleAfterSec;
    if (ageEl) {
      if (ageEl.textContent !== text) {
        setText(ageEl, text);
      }
      const title = stale ? t("staleTooltip", { age: text }) : t("ageTooltip");
      if (ageEl.title !== title) {
        ageEl.title = title;
      }
    }
    setData(root, "stale", String(stale));
  }, [row.id, staleAfterSec, store, t]);

  // Writes straight to the DOM: values change far more often than React should render
  const paint = useCallback(() => {
    const root = rootRef.current;
    const valueEl = valueRef.current;
    if (!root || !valueEl) {
      return;
    }
    const state = store.get(row.id);
    const value = state?.value;
    const error = state?.error;
    const own = autoDecimals(value);
    if (own != undefined) {
      decimals.current = Math.max(decimals.current, own);
    }
    const precision = row.precision ?? (own != undefined ? decimals.current : undefined);
    const text = error ?? formatValue(value, precision, enumNames);
    if (valueEl.textContent !== text) {
      setText(valueEl, text);
      valueEl.title = text;
      // Flash changes, but not the first value after adding a row or seeking
      if (flashChanges && hadValue.current && value != undefined && flashRef.current) {
        flashAnimation.current = restartFlash(flashRef.current, flashAnimation.current);
      }
    }
    hadValue.current = value != undefined;
    setData(root, "error", String(error != undefined));
    setData(root, "expandable", String(isExpandable(value)));
    if (sparkRef.current && sparkSize.current) {
      sparkHasLine.current = drawSparkline(
        sparkRef.current,
        sparkSize.current,
        state ? historyValues(state) : [],
        { color: lineColor, hasLine: sparkHasLine.current },
      );
    }
    if (expanded) {
      setTreeValue((prev) =>
        prev != undefined && prev.value === value && prev.text === text ? prev : { value, text },
      );
    }
    paintAge();
  }, [enumNames, expanded, flashChanges, lineColor, paintAge, row.id, row.precision, store]);

  useLayoutEffect(() => {
    painters.set(row.id, (what = "all") => {
      if (what === "age") {
        paintAge();
      } else {
        paint();
      }
    });
    paint();
    return () => {
      painters.delete(row.id);
    };
  }, [expanded, paint, paintAge, painters, row.id, showAge, sparklines]);

  // The sparkline sizes its backing store to the canvas: repaint when the canvas resizes
  const paintRef = useRef(paint);
  paintRef.current = paint;
  useEffect(() => {
    const canvas = sparkRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") {
      return;
    }
    const Observer = canvas.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const observer = new Observer(([entry]) => {
      if (entry) {
        sparkSize.current = { width: entry.contentRect.width, height: entry.contentRect.height };
        paintRef.current();
      }
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      sparkSize.current = undefined;
    };
  }, [sparklines]);

  // Dragging a row reorders it here, and adds its path to other panels (e.g. a Plot)
  // Not while editing, so the mouse can select text in the input
  const { dragRef } = useSeriesDrag(invalid || editing ? undefined : row.path);
  const setRoot = useCallback(
    (element: HTMLDivElement | null) => {
      rootRef.current = element;
      return element ? dragRef?.(element) : undefined;
    },
    [dragRef],
  );
  const onDragStart = useCallback(
    (event: React.DragEvent) => {
      event.dataTransfer.setData(DRAG_TYPE, row.id);
      event.dataTransfer.effectAllowed = "copyMove";
    },
    [row.id],
  );
  const onDragOver = useCallback(
    (event: React.DragEvent) => {
      if (event.dataTransfer.types.includes(DRAG_TYPE)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        onDragOverRow(row.id);
      }
    },
    [onDragOverRow, row.id],
  );
  const onDrop = useCallback(
    (event: React.DragEvent) => {
      const fromId = event.dataTransfer.getData(DRAG_TYPE);
      if (fromId) {
        event.preventDefault();
        onDropRow(fromId, row.id);
      }
    },
    [onDropRow, row.id],
  );

  return (
    <>
      <div
        ref={setRoot}
        className={cx(classes.row, { [classes.dropTarget]: isDropTarget })}
        data-testid="watch-row"
        data-expandable="false"
        data-expanded={expanded}
        data-editing={editing}
        draggable={!editing}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div ref={flashRef} data-flash className={classes.flash} />
        <IconButton
          data-expand
          size="small"
          className={classes.expandButton}
          aria-label={expanded ? t("collapse") : t("expand")}
          onClick={() => {
            setExpanded((prev) => !prev);
          }}
        >
          {expanded ? (
            <KeyboardArrowDownIcon fontSize="small" />
          ) : (
            <KeyboardArrowRightIcon fontSize="small" />
          )}
        </IconButton>
        {editing ? (
          <div className={cx(classes.name, classes.nameEditing)}>
            <span className={classes.hiddenName}>{row.label ?? row.path}</span>
            <PathEditor
              initialPath={row.path}
              schema={schema}
              onDone={(paths) => {
                onEditDone(row.id, paths);
              }}
            />
          </div>
        ) : (
          <Tooltip title={invalid ? t("invalidPath") : `${row.path} — ${t("openInPlot")}`}>
            <span
              role="button"
              tabIndex={0}
              className={cx(classes.name, { [classes.invalid]: invalid })}
              onClick={() => {
                onAction("openInPlot", row.id);
              }}
              onKeyDown={(event) => {
                if (findShortcut(WATCH_SHORTCUTS, event)?.id === "watch.openInPlot") {
                  event.preventDefault();
                  onAction("openInPlot", row.id);
                }
              }}
            >
              {row.label ?? row.path}
            </span>
          </Tooltip>
        )}
        <span ref={valueRef} data-value className={classes.value} />
        {row.unit != undefined && <span className={classes.unit}>{row.unit}</span>}
        {sparklines && <canvas ref={sparkRef} className={classes.sparkline} />}
        {showAge && <span ref={ageRef} data-age className={classes.age} />}
        <span data-actions className={classes.actions}>
          {actionButtons.map(({ action, Icon, title }) => (
            <Tooltip key={action} title={title}>
              <IconButton
                size="small"
                onClick={() => {
                  onAction(action, row.id);
                }}
              >
                <Icon fontSize="inherit" />
              </IconButton>
            </Tooltip>
          ))}
        </span>
      </div>
      {expanded && treeValue && (
        <WatchTree
          value={treeValue.value}
          path={row.path}
          fallbackText={treeValue.text}
          onAddPath={(path, options) => {
            onAddPath(row.id, path, options);
          }}
        />
      )}
    </>
  );
});
