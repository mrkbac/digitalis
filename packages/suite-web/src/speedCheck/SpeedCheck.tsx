// SPDX-License-Identifier: MPL-2.0

import { add, fromSec, subtract, toSec } from "@foxglove/rostime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useLatest } from "@digitalis/hooks";
import { AppBar } from "@digitalis/suite-base/components/AppBar";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useScreenWakeLock } from "@digitalis/suite-base/hooks/useScreenWakeLock";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { Button, Typography } from "@digitalis/suite-base/ui";

import classes from "./SpeedCheck.module.css";
import { DeviceInfo, readDevice } from "./device";
import { startDrag } from "./gestures";
import { StepResult, measure } from "./measure";
import { loadRecording, removeRecording } from "./recording";
import { STEPS, Step } from "./steps";

const WARM_UP_MS = 2500;
const WAIT_LIMIT_MS = 60_000;

type StepReport = {
  id: string;
  label: string;
  /** Longest stall while the panels opened. */
  openStallMs?: number;
  /** Seconds of recording played per second. */
  playedSpeed?: number;
  /** How often the shown time changed per second. */
  updatesPerSec?: number;
  error?: string;
} & Partial<StepResult>;

type Report = {
  build: string;
  /** Whether the page was hidden at some point, which stops drawing. */
  wasHidden: boolean;
  device: DeviceInfo;
  steps: StepReport[];
};

type Phase =
  | { kind: "start" }
  | { kind: "running"; text: string }
  | { kind: "done"; report: Report }
  | { kind: "failed"; message: string };

const sleep = async (ms: number) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
};

async function waitFor(what: string, isReady: () => boolean): Promise<void> {
  const startedAt = performance.now();
  while (!isReady()) {
    if (performance.now() - startedAt > WAIT_LIMIT_MS) {
      throw new Error(`Waited too long for ${what}`);
    }
    await sleep(50);
  }
}

function buildName(): string {
  const src = document.querySelector<HTMLScriptElement>('script[src*="main."]')?.src ?? "";
  return src.slice(src.lastIndexOf("/") + 1);
}

function stepsToRun(): Step[] {
  const only = new URLSearchParams(window.location.search).get("speed-check-steps")?.split(",");
  return STEPS.filter((step) => only?.includes(step.id) ?? true);
}

/** The display's refresh rate, from the step that reached the highest one. */
function displayHz(report: Report): number {
  return Math.max(...report.steps.map((step) => step.frames?.hz ?? 0));
}

/** Runs through typical work with the sample recording and shows how smooth it was. */
function SpeedCheck(): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>({ kind: "start" });
  const [isCopied, setIsCopied] = useState(false);
  const [stepCount] = useState(() => stepsToRun().length);
  // Opening the recording replaces the pipeline while run() waits for it
  const latestGetPipeline = useLatest(useMessagePipelineGetter());
  const getPipeline = () => latestGetPipeline.current();
  const { sidebarActions } = useWorkspaceActions();
  const { selectSource } = usePlayerSelection();
  const layoutManager = useLayoutManager();
  const { setSelectedLayoutId, getCurrentLayoutState } = useCurrentLayoutActions();
  const wasHidden = useRef(false);
  useScreenWakeLock({ active: phase.kind === "running" });

  useEffect(() => {
    const onChange = () => {
      wasHidden.current ||= document.hidden;
    };
    document.addEventListener("visibilitychange", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
    };
  }, []);

  const runStep = async (step: Step): Promise<StepReport> => {
    const seek = (seconds: number) => {
      const { seekPlayback, playerState } = getPipeline();
      const start = playerState.activeData?.startTime;
      if (seekPlayback && start) {
        seekPlayback(add(start, fromSec(seconds)));
      }
    };
    getPipeline().pausePlayback?.();
    const layout = await layoutManager.saveNewLayout({
      name: "Speed check",
      data: step.layout,
      permission: "CREATOR_WRITE",
    });
    try {
      setSelectedLayoutId(layout.id);
      seek(0);
      await waitFor(
        "the panels",
        () => getCurrentLayoutState().selectedLayout?.data?.layout != undefined,
      );
      if (step.isPlaying) {
        getPipeline().startPlayback?.();
      }
      const warmUp = await measure(WARM_UP_MS);
      if (!step.isPlaying) {
        // Paused steps look at a moment in the middle, with everything on screen
        seek(8);
        await sleep(1500);
      }

      const drag =
        step.gesture != undefined && step.gesture !== "scrub" ? startDrag(step.gesture) : undefined;
      const activeData = () => getPipeline().playerState.activeData;
      const timeBefore = activeData()?.currentTime;
      const startedAt = performance.now();
      let lastSeekAt = 0;
      let updates = 0;
      let lastTime = timeBefore;
      const result = await measure(step.measureMs, (elapsedMs) => {
        drag?.move(elapsedMs);
        const time = activeData()?.currentTime;
        if (time !== lastTime) {
          lastTime = time;
          updates++;
        }
        if (step.gesture === "scrub" && elapsedMs - lastSeekAt >= 100) {
          lastSeekAt = elapsedMs;
          seek(10 + 8 * Math.sin(elapsedMs / 1000));
        }
      });
      drag?.end();
      if (step.gesture === "orbit" && result.gpu.drawnPerSec === 0) {
        throw new Error("The view did not turn");
      }
      const timeAfter = activeData()?.currentTime;
      const seconds = (performance.now() - startedAt) / 1000;
      return {
        id: step.id,
        label: step.label,
        openStallMs: warmUp.frames.msMax,
        ...(step.isPlaying && timeBefore && timeAfter
          ? {
              playedSpeed: Number((toSec(subtract(timeAfter, timeBefore)) / seconds).toFixed(2)),
            }
          : {}),
        updatesPerSec: Number((updates / seconds).toFixed(1)),
        ...result,
      };
    } finally {
      getPipeline().pausePlayback?.();
      await layoutManager.deleteLayout({ id: layout.id });
    }
  };

  const run = async () => {
    try {
      wasHidden.current = false;
      setPhase({ kind: "running", text: "Loading the recording" });
      const device = await readDevice();
      let shown = 0;
      const file = await loadRecording((share) => {
        const percent = Math.floor(share * 100);
        if (percent !== shown) {
          shown = percent;
          setPhase({ kind: "running", text: `Downloading the recording: ${percent}%` });
        }
      });
      await selectSource("mcap-local-file", { type: "file", files: [file] });
      await waitFor(
        "the recording",
        () =>
          getPipeline().playerState.presence === PlayerPresence.PRESENT &&
          getPipeline().playerState.activeData != undefined &&
          getPipeline().seekPlayback != undefined,
      );

      sidebarActions.left.setOpen(false);
      sidebarActions.right.setOpen(false);

      const steps = stepsToRun();
      const reports: StepReport[] = [];
      for (const [i, step] of steps.entries()) {
        setPhase({ kind: "running", text: `${i + 1} of ${steps.length}: ${step.label}` });
        try {
          reports.push(await runStep(step));
        } catch (error) {
          reports.push({ id: step.id, label: step.label, error: String(error) });
        }
      }
      setPhase({
        kind: "done",
        report: { build: buildName(), wasHidden: wasHidden.current, device, steps: reports },
      });
    } catch (error) {
      setPhase({ kind: "failed", message: String(error) });
    }
  };

  if (phase.kind === "running") {
    return createPortal(
      <Typography variant="body2" className={classes.banner} data-testid="speed-check-running">
        {phase.text}
      </Typography>,
      document.body,
    );
  }

  return createPortal(
    <div className={classes.page}>
      <div className={classes.content}>
        <Typography variant="h3">Speed check</Typography>
        {phase.kind === "start" && (
          <>
            <Typography>
              Plays a sample recording in {stepCount} short steps and measures how smoothly this
              device draws them. It takes about {stepCount > 5 ? "three minutes" : "one minute"}.
              Leave the screen on and do not touch it until it is done.
            </Typography>
            <Typography>
              The recording is 309 MB: use Wi-Fi. A second run does not download it again.
            </Typography>
            <Typography>
              Nothing is sent anywhere. At the end you see the results and can copy them.
            </Typography>
            <Button variant="contained" size="large" onClick={() => void run()}>
              Start
            </Button>
          </>
        )}
        {phase.kind === "failed" && (
          <>
            <Typography color="error">{phase.message}</Typography>
            <Button variant="contained" onClick={() => void run()}>
              Try again
            </Button>
          </>
        )}
        {phase.kind === "done" && (
          <>
            {phase.report.wasHidden && (
              <Typography color="error">
                The page was in the background for a while, so some numbers are too low. Please run
                it again.
              </Typography>
            )}
            <Button
              variant="contained"
              size="large"
              onClick={() => {
                void navigator.clipboard
                  .writeText(String(JSON.stringify(phase.report)))
                  .then(() => {
                    setIsCopied(true);
                  });
              }}
            >
              {isCopied ? "Copied, now paste it in the chat" : "Copy results"}
            </Button>
            <table className={classes.results}>
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Frames per second</th>
                  <th>Longest stall</th>
                </tr>
              </thead>
              <tbody>
                {phase.report.steps.map((step) => (
                  <tr key={step.id}>
                    <td>{step.label}</td>
                    {step.frames ? (
                      <>
                        <td>
                          {Math.round(step.frames.fps)} of {displayHz(phase.report)}
                        </td>
                        <td>{Math.round(step.frames.msMax)} ms</td>
                      </>
                    ) : (
                      <td colSpan={2}>{step.error}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <details>
              <summary>What gets copied</summary>
              <pre className={classes.raw} data-testid="speed-check-report">
                {JSON.stringify(phase.report, undefined, 1)}
              </pre>
            </details>
            <Button onClick={() => void run()}>Run again</Button>
            <Button onClick={() => void removeRecording()}>Delete the downloaded recording</Button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function SpeedCheckAppBar(): React.JSX.Element {
  return (
    <>
      <AppBar />
      <SpeedCheck />
    </>
  );
}
