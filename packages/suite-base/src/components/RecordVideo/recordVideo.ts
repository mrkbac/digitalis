// SPDX-License-Identifier: MPL-2.0

import { recordClip } from "@digitalis/suite-base/components/AgentChat/capturePanel";
import { ClipStage } from "@digitalis/suite-base/components/AgentChat/clipLayout";

import { useRecordVideo } from "./useRecordVideo";

/**
 * Records a video, then shows it in the dialog, or why there is none. Call from a click: browsers
 * only ask to share the tab right after one.
 */
export async function recordVideo(
  request: ClipStage | "layout",
  { durationMs, onStart, onEnd }: { durationMs?: number; onStart: () => void; onEnd: () => void },
): Promise<void> {
  const set = useRecordVideo.setState;
  const finish = new AbortController();
  set({
    state: {
      phase: "recording",
      stop: () => {
        finish.abort();
      },
    },
  });
  try {
    const video = await recordClip(request, {
      durationMs,
      onStart,
      // Nothing here throws a video away while it records.
      signal: new AbortController().signal,
      finish: finish.signal,
    });
    set({ state: { phase: "done", video } });
  } catch (error) {
    set({ state: { phase: "setup", error: error as Error } });
  } finally {
    onEnd();
  }
}
