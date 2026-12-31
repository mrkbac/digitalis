// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import {
  type MessagePipelineContext,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { panelTitle } from "@digitalis/suite-base/components/PanelLayout";
import {
  type LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  type PanelStateStore,
  usePanelStateStore,
} from "@digitalis/suite-base/context/PanelStateContext";
import { IconButton, Paper, Popper, Tooltip, Typography } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { type PanelDrawStats, watchDrawStats } from "@digitalis/suite-base/util/panelDrawStats";
import { useTheme } from "@digitalis/theme";
import { CloseIcon, PinIcon } from "@digitalis/theme/src/icons";

import classes from "./PerformanceIndicator.module.css";

const selectDefaultTitles = (store: PanelStateStore) => store.defaultTitles;
const selectConfigById = (state: LayoutState) => state.selectedLayout?.data?.configById;

const SPARK_WIDTH = 30;
const SPARK_HEIGHT = 20;
/** Samples kept for the sparkline, one per second. */
const HISTORY = 30;

type HeapInfo = { usedJSHeapSize: number; jsHeapSizeLimit: number };

type DebugStats = {
  /** Frames the browser produced; on an idle page this is the display refresh rate. */
  fps: number;
  /** Highest FPS seen so far: the display refresh rate, the target the FPS readout is judged by. */
  refreshFps: number;
  /** Frames that showed new player data: a redraw of the panels, at most one per frame. */
  draws: number;
  /** Longest gap between two frames in the last sample, i.e. the worst stutter the user saw. */
  maxFrameMs: number;
  /** Chrome-only `performance.memory`. */
  heap?: HeapInfo;
  /** `maxFrameMs` of the last {@link HISTORY} samples, oldest first. */
  history: readonly number[];
  /** Nothing has changed for a while, so nothing is measured either: counting keeps the CPU awake. */
  isIdle: boolean;
};

const SAMPLE_MS = 1000;
const IDLE_AFTER_MS = 3000;
/** Input can move a camera or scroll a list without new data */
const INPUT_EVENTS = ["pointermove", "pointerdown", "wheel", "keydown"] as const;

function useDebugStats(): DebugStats | undefined {
  const [stats, setStats] = useState<DebugStats>();
  const subscribe = useMessagePipelineSubscribe();

  useEffect(() => {
    let frames = 0;
    let draws = 0;
    let refreshFps = 0;
    // Panels render a new player state in the next frame; several states before one frame show as
    // one redraw, and store changes that aren't a new player state don't redraw anything
    let pendingDraw = false;
    let lastPlayerState: MessagePipelineContext["playerState"] | undefined;
    let maxFrameMs = 0;
    let lastFrame = 0;
    let lastSample = 0;
    let lastActivity = 0;
    let history: number[] = [];
    let rafId: number | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;

    const onFrame = (now: number) => {
      frames++;
      if (pendingDraw) {
        pendingDraw = false;
        draws++;
      }
      maxFrameMs = Math.max(maxFrameMs, now - lastFrame);
      lastFrame = now;
      rafId = requestAnimationFrame(onFrame);
    };
    const stop = () => {
      if (rafId != undefined) {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      clearInterval(interval);
    };
    const start = () => {
      stop();
      lastFrame = lastSample = lastActivity = performance.now();
      frames = draws = maxFrameMs = 0;
      rafId = requestAnimationFrame(onFrame);
      interval = setInterval(sample, SAMPLE_MS);
    };

    const sample = () => {
      const now = performance.now();
      if (now - lastActivity > IDLE_AFTER_MS) {
        stop();
        setStats((prev) => prev && { ...prev, isIdle: true });
        return;
      }
      const fps = (frames * 1000) / (now - lastSample);
      refreshFps = Math.max(refreshFps, fps);
      // Include the frame still pending, or a full stall would read as 0 ms.
      const sampleMaxMs = Math.max(maxFrameMs, now - lastFrame);
      history = [...history.slice(1 - HISTORY), sampleMaxMs];
      setStats({
        fps,
        refreshFps,
        draws: (draws * 1000) / (now - lastSample),
        maxFrameMs: sampleMaxMs,
        heap: (performance as { memory?: HeapInfo }).memory,
        history,
        isIdle: false,
      });
      frames = draws = maxFrameMs = 0;
      lastSample = now;
      // The pending frame's gap so far is in this sample; the next one counts only the rest.
      lastFrame = Math.max(lastFrame, now);
    };

    const onActivity = () => {
      if (rafId == undefined) {
        if (!document.hidden) {
          start();
        }
      } else {
        lastActivity = performance.now();
      }
    };
    const unsubscribe = subscribe((state) => {
      if (state.playerState !== lastPlayerState) {
        lastPlayerState = state.playerState;
        pendingDraw = true;
        onActivity();
      }
    });
    for (const type of INPUT_EVENTS) {
      document.addEventListener(type, onActivity, { capture: true, passive: true });
    }

    // Frames pause while hidden; start fresh on return (new history, full first window) so the
    // hidden time reads neither as a stall nor as a short window with an inflated frame rate.
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else {
        history = [];
        start();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    onVisibilityChange();

    return () => {
      stop();
      for (const type of INPUT_EVENTS) {
        document.removeEventListener(type, onActivity, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe();
    };
  }, [subscribe]);

  return stats;
}

const HAS_HEAP = (performance as { memory?: HeapInfo }).memory != undefined;

/** At most 5 characters, so it always fits the fixed stat width. */
function formatMs(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)}ms` : `${Math.min(ms / 1000, 99.9).toFixed(1)}s`;
}

function toMB(bytes: number): string {
  return Math.round(bytes / 1024 / 1024).toLocaleString();
}

type Level = "warn" | "bad" | undefined;

function level(value: number, warnAt: number, badAt: number): Level {
  return value >= badAt ? "bad" : value >= warnAt ? "warn" : undefined;
}

const FRAME_WARN_MS = 50;
const FRAME_BAD_MS = 200;

const levelClass = (l: Level) => cx(l === "warn" && classes.warn, l === "bad" && classes.bad);

function fpsLevelOf(stats: DebugStats | undefined): Level {
  if (!stats || stats.isIdle) {
    return undefined;
  }
  return stats.fps < stats.refreshFps / 3
    ? "bad"
    : stats.fps < stats.refreshFps * 0.75
      ? "warn"
      : undefined;
}

const frameLevelOf = (stats: DebugStats | undefined) =>
  stats?.isIdle === false ? level(stats.maxFrameMs, FRAME_WARN_MS, FRAME_BAD_MS) : undefined;

const heapPercentOf = (heap: HeapInfo) => (heap.usedJSHeapSize / heap.jsHeapSizeLimit) * 100;

const heapLevelOf = (percent: number | undefined) =>
  percent != undefined ? level(percent, 60, 85) : undefined;

/** Log scale from one 120 Hz frame (empty) to 256 ms (full), so both jank and stalls read. */
function barHeight(ms: number): number {
  const t = Math.log2(Math.max(ms, 8) / 8) / Math.log2(256 / 8);
  return Math.max(1, Math.min(1, t) * SPARK_HEIGHT);
}

/** Worst frame per second over the last {@link HISTORY} seconds; the newest bar is on the right. */
function Sparkline(props: { history: readonly number[] }): React.JSX.Element {
  const theme = useTheme();
  const barWidth = SPARK_WIDTH / HISTORY;
  const offset = HISTORY - props.history.length;
  const colors = {
    bad: theme.palette.error.main,
    warn: theme.palette.warning.main,
    ok: theme.palette.text.disabled,
  };
  return (
    <svg
      className={classes.spark}
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      aria-hidden
    >
      <line
        x1={0}
        x2={SPARK_WIDTH}
        y1={SPARK_HEIGHT - 0.5}
        y2={SPARK_HEIGHT - 0.5}
        stroke={theme.palette.divider}
      />
      {props.history.map((ms, i) => {
        const h = barHeight(ms);
        return (
          <rect
            key={i}
            x={(offset + i) * barWidth}
            y={SPARK_HEIGHT - h}
            width={barWidth}
            height={h}
            fill={colors[level(ms, FRAME_WARN_MS, FRAME_BAD_MS) ?? "ok"]}
          />
        );
      })}
    </svg>
  );
}

const numberFormat = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

const formatCount = (count: number | undefined) =>
  count != undefined ? numberFormat.format(count) : "–";

const formatPanelMs = (ms: number | undefined) =>
  ms != undefined ? ms.toFixed(ms < 100 ? 1 : 0) : "–";

/** A row for each 3D and Image panel. They measure themselves only while this is shown. */
function PanelRows(): React.JSX.Element | undefined {
  const { t } = useTranslation("appBar");
  const [panels, setPanels] = useState<readonly PanelDrawStats[]>([]);
  // Before the card shows, so that it opens at its final size
  useLayoutEffect(() => watchDrawStats(setPanels, SAMPLE_MS), []);
  const panelCatalog = useContext(PanelCatalogContext);
  const configById = useCurrentLayoutSelector(selectConfigById);
  const defaultTitles = usePanelStateStore(selectDefaultTitles);

  if (panels.length === 0) {
    return undefined;
  }
  return (
    <table className={cx(classes.table, classes.panels)} data-testid="performance-panels">
      <thead>
        <tr>
          <th>{t("performancePanel")}</th>
          <th>fps</th>
          <th>CPU ms</th>
          <th>GPU ms</th>
          <th>{t("performanceDrawCalls")}</th>
          <th>{t("performanceTriangles")}</th>
        </tr>
      </thead>
      <tbody>
        {panels.map((panel, i) => (
          <tr key={i}>
            <th className={classes.panelName}>
              {panelCatalog &&
                panelTitle(
                  panel.panelId,
                  configById?.[panel.panelId]?.[PANEL_TITLE_CONFIG_KEY] ??
                    defaultTitles[panel.panelId],
                  panelCatalog,
                )}
            </th>
            <td>{panel.drawsPerSecond.toFixed(0)}</td>
            <td>{formatPanelMs(panel.cpuMs)}</td>
            <td>{formatPanelMs(panel.gpuMs)}</td>
            <td>{formatCount(panel.drawCalls)}</td>
            <td>{formatCount(panel.triangles)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Keeps this much of the card inside the window while it is dragged. */
const EDGE_PX = 8;

function PerformanceCard({
  stats,
  anchorEl,
  onClose,
}: {
  stats: DebugStats | undefined;
  anchorEl: HTMLElement;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("appBar");
  const [isPinned, setIsPinned] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const cardRef = useRef<HTMLDivElement>(undefined);
  /** Where a drag took hold: the pointer minus the offset, and how far the card may go */
  const dragRef = useRef({ x: 0, y: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 });

  const setCard = useCallback((card: HTMLDivElement | null) => {
    cardRef.current = card ?? undefined;
    // So that Tab goes on to its buttons
    card?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (isPinned) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (cardRef.current?.contains(target) !== true && !anchorEl.contains(target)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [anchorEl, isPinned, onClose]);

  const heapPercent = stats?.heap && heapPercentOf(stats.heap);
  return (
    <Popper
      open
      anchorEl={anchorEl}
      placement="bottom-end"
      onClose={onClose}
      ignoresEscape={isPinned}
    >
      <Paper
        ref={setCard}
        elevation={8}
        role="dialog"
        tabIndex={-1}
        aria-label={t("performance")}
        className={classes.card}
        style={{ translate: `${offset.x}px ${offset.y}px` }}
        data-testid="performance-card"
      >
        <div
          className={classes.header}
          onPointerDown={(event) => {
            const rect = cardRef.current?.getBoundingClientRect();
            if (
              rect &&
              event.button === 0 &&
              (event.target as Element).closest("button") == undefined
            ) {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = {
                x: event.clientX - offset.x,
                y: event.clientY - offset.y,
                minX: offset.x + EDGE_PX - rect.left,
                maxX: offset.x + window.innerWidth - EDGE_PX - rect.right,
                minY: offset.y + EDGE_PX - rect.top,
                maxY: offset.y + window.innerHeight - EDGE_PX - rect.bottom,
              };
            }
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              const drag = dragRef.current;
              setOffset({
                x: Math.max(drag.minX, Math.min(drag.maxX, event.clientX - drag.x)),
                y: Math.max(drag.minY, Math.min(drag.maxY, event.clientY - drag.y)),
              });
            }
          }}
        >
          <Typography variant="subtitle2" className={classes.title}>
            {t("performance")}
          </Typography>
          <Tooltip title={isPinned ? t("performanceUnpin") : t("performancePin")}>
            <IconButton
              size="small"
              color={isPinned ? "primary" : "inherit"}
              aria-pressed={isPinned}
              onClick={() => {
                setIsPinned(!isPinned);
              }}
            >
              <PinIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("performanceClose")}>
            <IconButton size="small" onClick={onClose}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </div>
        <table className={classes.table}>
          <tbody>
            <tr>
              <th>{t("performanceFrameRate")}</th>
              <td className={levelClass(fpsLevelOf(stats))}>
                {stats?.isIdle === true
                  ? t("performanceIdle")
                  : stats
                    ? `${stats.fps.toFixed(0)} / ${stats.refreshFps.toFixed(0)} fps`
                    : "–"}
              </td>
            </tr>
            <tr>
              <th>{t("performanceWorstFrame")}</th>
              <td className={levelClass(frameLevelOf(stats))}>
                {stats?.isIdle === false ? formatMs(stats.maxFrameMs) : "–"}
              </td>
            </tr>
            <tr>
              <th>{t("performanceDataRedraws")}</th>
              <td>{stats?.isIdle === false ? `${stats.draws.toFixed(0)} /s` : "–"}</td>
            </tr>
            {HAS_HEAP && (
              <tr>
                <th>{t("performanceMemory")}</th>
                <td className={levelClass(heapLevelOf(heapPercent))}>
                  {stats?.heap && heapPercent != undefined
                    ? `${toMB(stats.heap.usedJSHeapSize)} / ${toMB(stats.heap.jsHeapSizeLimit)} MB (${heapPercent.toFixed(0)}%)`
                    : "–"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <PanelRows />
        <Typography variant="caption" className={classes.note}>
          {t("performanceNote", { seconds: HISTORY })}
        </Typography>
      </Paper>
    </Popper>
  );
}

/**
 * The app bar's performance graph: a sparkline of the worst frame per second, plus frame rate,
 * worst frame and JS heap, colored when they look unhealthy. A click opens the details, with the
 * drawing of each panel.
 */
export function PerformanceIndicator(): React.JSX.Element {
  const { t } = useTranslation("appBar");
  const stats = useDebugStats();
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setAnchorEl(undefined);
  }, []);
  useContributeCommands(() => [
    {
      id: "app.performance",
      title: t("performance"),
      keywords: ["fps", "frame rate", "stats", "memory", "slow", "gpu"],
      searchOnly: true,
      run: () => {
        setAnchorEl(buttonRef.current ?? undefined);
      },
    },
  ]);

  const heapPercent = stats?.heap && heapPercentOf(stats.heap);

  // Always render the same box (placeholders until the first sample) so the app bar never shifts.
  return (
    <>
      <Tooltip arrow={false} title={anchorEl ? "" : t("performanceHint")}>
        <button
          type="button"
          ref={buttonRef}
          className={cx(classes.root, { "ui-selected": anchorEl })}
          data-testid="perf-indicator"
          aria-label={t("performance")}
          aria-expanded={anchorEl != undefined}
          onClick={(event) => {
            setAnchorEl(anchorEl ? undefined : event.currentTarget);
          }}
        >
          <Sparkline history={stats?.history ?? []} />
          <span className={classes.lines}>
            <span className={classes.line}>
              {stats?.isIdle === true ? (
                <span className={classes.unit}>{t("performanceIdle")}</span>
              ) : (
                <>
                  <span className={cx(classes.fps, levelClass(fpsLevelOf(stats)))}>
                    {stats ? stats.fps.toFixed(0) : "–"}
                  </span>
                  <span className={classes.unit}> fps</span>
                </>
              )}
            </span>
            <span className={cx(classes.line, classes.dim)}>
              <span className={cx(classes.ms, levelClass(frameLevelOf(stats)))}>
                {stats?.isIdle === false ? formatMs(stats.maxFrameMs) : "–"}
              </span>
              {HAS_HEAP && (
                <>
                  {" · "}
                  <span className={levelClass(heapLevelOf(heapPercent))}>
                    {heapPercent != undefined ? `${heapPercent.toFixed(0)}%` : "–"}
                  </span>
                </>
              )}
            </span>
          </span>
        </button>
      </Tooltip>
      {anchorEl && <PerformanceCard stats={stats} anchorEl={anchorEl} onClose={close} />}
    </>
  );
}
