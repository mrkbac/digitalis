// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { create } from "zustand";

/**
 * Frames that 3D panels found in message headers but that no transform connects to anything,
 * e.g. a sensor missing from tf_static. Other panels (the Transform Tree) list them so they can
 * be attached. Kept in memory only: it describes the open data, not the layout.
 */
type UnattachedFramesState = {
  /** Sorted frame ids, per reporting panel */
  byPanel: ReadonlyMap<string, readonly string[]>;
  report: (panelKey: string, frames: readonly string[] | undefined) => void;
};

export const useUnattachedFramesStore = create<UnattachedFramesState>()((set, get) => ({
  byPanel: new Map(),
  report: (panelKey, frames) => {
    const previous = get().byPanel.get(panelKey);
    if (frames == undefined || frames.length === 0) {
      if (previous != undefined) {
        const byPanel = new Map(get().byPanel);
        byPanel.delete(panelKey);
        set({ byPanel });
      }
      return;
    }
    if (!_.isEqual(previous, frames)) {
      set({ byPanel: new Map(get().byPanel).set(panelKey, frames) });
    }
  },
}));

/** Every frame any panel reported, sorted */
export function allUnattachedFrames(state: Pick<UnattachedFramesState, "byPanel">): string[] {
  return [...new Set([...state.byPanel.values()].flat())].sort();
}
