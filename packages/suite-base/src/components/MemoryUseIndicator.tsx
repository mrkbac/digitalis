// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { makeStyles } from "tss-react/mui";

import {
  type MessagePipelineContext,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { fontWeight } from "@digitalis/theme";

const SPARK_WIDTH = 30;
const SPARK_HEIGHT = 20;
/** Samples kept for the sparkline, one per second. */
const HISTORY = 30;

const useStyles = makeStyles()((theme) => ({
  // Fixed box + strict containment: changing the text relayouts only this box, never the app bar.
  root: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    width: `calc(${SPARK_WIDTH}px + ${theme.spacing(0.5)} + 11ch)`,
    height: "2.4em",
    padding: theme.spacing(0, 0.5),
    borderRadius: theme.shape.borderRadius,
    fontSize: theme.typography.caption.fontSize,
    fontVariantNumeric: "tabular-nums",
    overflow: "hidden",
    contain: "strict",
    cursor: "default",
    "&:hover": { backgroundColor: theme.palette.action.hover },
    "&:focus-visible": { outline: `1px solid ${theme.palette.primary.main}` },
  },
  spark: { flex: "none", display: "block" },
  lines: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    whiteSpace: "nowrap",
  },
  line: { lineHeight: 1.15 },
  unit: { color: theme.palette.text.secondary },
  dim: { color: theme.palette.text.secondary },
  warn: { color: theme.palette.warning.main },
  bad: { color: theme.palette.error.main },
  table: {
    borderCollapse: "collapse",
    fontVariantNumeric: "tabular-nums",
    "& th": { textAlign: "left", fontWeight: fontWeight.regular, paddingRight: theme.spacing(1.5) },
    "& td": { textAlign: "right" },
  },
  note: { display: "block", marginTop: theme.spacing(0.5), opacity: 0.8 },
}));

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
};

const SAMPLE_MS = 1000;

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
    const unsubscribe = subscribe((state) => {
      if (state.playerState !== lastPlayerState) {
        lastPlayerState = state.playerState;
        pendingDraw = true;
      }
    });
    let maxFrameMs = 0;
    let lastFrame = performance.now();
    let lastSample = lastFrame;
    let history: number[] = [];

    let rafId = requestAnimationFrame(function onFrame(now) {
      frames++;
      if (pendingDraw) {
        pendingDraw = false;
        draws++;
      }
      maxFrameMs = Math.max(maxFrameMs, now - lastFrame);
      lastFrame = now;
      rafId = requestAnimationFrame(onFrame);
    });

    const sample = () => {
      const now = performance.now();
      // Hidden tabs pause frames; a sample then would read as a false stall.
      if (!document.hidden) {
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
        });
      }
      frames = draws = maxFrameMs = 0;
      lastSample = now;
      // The pending frame's gap so far is in this sample; the next one counts only the rest.
      lastFrame = Math.max(lastFrame, now);
    };
    let interval = setInterval(sample, SAMPLE_MS);

    // Frames pause while hidden; start fresh on return (new history, full first window) so the
    // hidden time reads neither as a stall nor as a short window with an inflated frame rate.
    const onVisibilityChange = () => {
      if (!document.hidden) {
        lastFrame = lastSample = performance.now();
        frames = draws = maxFrameMs = 0;
        history = [];
        clearInterval(interval);
        interval = setInterval(sample, SAMPLE_MS);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(interval);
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

/** Log scale from one 120 Hz frame (empty) to 256 ms (full), so both jank and stalls read. */
function barHeight(ms: number): number {
  const t = Math.log2(Math.max(ms, 8) / 8) / Math.log2(256 / 8);
  return Math.max(1, Math.min(1, t) * SPARK_HEIGHT);
}

/** Worst frame per second over the last {@link HISTORY} seconds; the newest bar is on the right. */
function Sparkline(props: { history: readonly number[] }): React.JSX.Element {
  const { classes, theme } = useStyles();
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

/**
 * Compact app bar debug readout: a sparkline of the worst frame per second, plus frame rate, worst
 * frame and JS heap, colored when they look unhealthy. The tooltip has the full breakdown.
 */
function MemoryUseIndicator(): React.JSX.Element {
  const stats = useDebugStats();
  const { classes, cx } = useStyles();

  const heapPercent = stats?.heap
    ? (stats.heap.usedJSHeapSize / stats.heap.jsHeapSizeLimit) * 100
    : undefined;

  const fpsLevel: Level = !stats
    ? undefined
    : stats.fps < stats.refreshFps / 3
      ? "bad"
      : stats.fps < stats.refreshFps * 0.75
        ? "warn"
        : undefined;
  const frameLevel = stats ? level(stats.maxFrameMs, FRAME_WARN_MS, FRAME_BAD_MS) : undefined;
  const heapLevel = heapPercent != undefined ? level(heapPercent, 60, 85) : undefined;
  const levelClass = (l: Level) => cx({ [classes.warn]: l === "warn", [classes.bad]: l === "bad" });

  const tooltip = stats && (
    <>
      <table className={classes.table}>
        <tbody>
          <tr>
            <th>Frame rate</th>
            <td className={levelClass(fpsLevel)}>
              {stats.fps.toFixed(0)} / {stats.refreshFps.toFixed(0)} fps
            </td>
          </tr>
          <tr>
            <th>Data redraws</th>
            <td>{stats.draws.toFixed(0)} /s</td>
          </tr>
          <tr>
            <th>Worst frame</th>
            <td className={levelClass(frameLevel)}>{formatMs(stats.maxFrameMs)}</td>
          </tr>
          {stats.heap && heapPercent != undefined && (
            <tr>
              <th>JS heap</th>
              <td className={levelClass(heapLevel)}>
                {toMB(stats.heap.usedJSHeapSize)} / {toMB(stats.heap.jsHeapSizeLimit)} MB (
                {heapPercent.toFixed(1)}%)
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Typography variant="caption" className={classes.note}>
        Numbers cover the last second. Graph: worst frame per second over the last {HISTORY}s.
      </Typography>
    </>
  );

  // Always render the same box (placeholders until the first sample) so the app bar never shifts.
  return (
    <Tooltip
      arrow={false}
      title={tooltip ?? ""}
      placement="bottom"
      enterTouchDelay={0}
      leaveTouchDelay={4000}
    >
      <div className={classes.root} data-testid="perf-indicator" tabIndex={0}>
        <Sparkline history={stats?.history ?? []} />
        <div className={classes.lines}>
          <span className={classes.line}>
            <span className={levelClass(fpsLevel)}>{stats ? stats.fps.toFixed(0) : "–"}</span>
            <span className={classes.unit}> fps</span>
          </span>
          <span className={cx(classes.line, classes.dim)}>
            <span className={levelClass(frameLevel)}>
              {stats ? formatMs(stats.maxFrameMs) : "–"}
            </span>
            {HAS_HEAP && (
              <>
                {" · "}
                <span className={levelClass(heapLevel)}>
                  {heapPercent != undefined ? `${heapPercent.toFixed(0)}%` : "–"}
                </span>
              </>
            )}
          </span>
        </div>
      </div>
    </Tooltip>
  );
}

export { MemoryUseIndicator };
