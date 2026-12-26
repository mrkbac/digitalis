// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

import { recordClip } from "@digitalis/suite-base/components/AgentChat/capturePanel";
import { ClipStage } from "@digitalis/suite-base/components/AgentChat/clipLayout";

type RecordVideoState =
  | { phase: "closed" }
  | { phase: "setup"; error?: Error }
  /** From the browser's share prompt to the last frame; `stop` ends it and keeps the video. */
  | { phase: "recording"; stop: () => void }
  | { phase: "done"; video: Blob };

type RecordVideoStore = {
  state: RecordVideoState;
  show: () => void;
  close: () => void;
  /** Call from a click: browsers only ask to share the tab right after one. */
  record: (
    request: ClipStage | "layout",
    options: { durationMs?: number; onStart: () => void; onEnd: () => void },
  ) => Promise<void>;
};

/** The video being set up or recorded, for the button that starts and stops it and its dialog. */
export const useRecordVideo = create<RecordVideoStore>()((set, get) => ({
  state: { phase: "closed" },
  show: () => {
    if (get().state.phase === "closed") {
      set({ state: { phase: "setup" } });
    }
  },
  close: () => {
    if (get().state.phase !== "recording") {
      set({ state: { phase: "closed" } });
    }
  },
  record: async (request, { durationMs, onStart, onEnd }) => {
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
  },
}));
