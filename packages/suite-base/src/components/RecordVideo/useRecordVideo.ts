// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

/** Whether this browser can record panels: desktop Chrome and Edge can (Region Capture). */
export function canRecordVideo(): boolean {
  return "CropTarget" in globalThis && "MediaRecorder" in globalThis;
}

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
};

/**
 * The video being set up or recorded, for the button that starts and stops it and its dialog. In the
 * startup bundle, so without the recorder.
 */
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
}));
