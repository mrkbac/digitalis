// SPDX-License-Identifier: MPL-2.0

import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";

import { pinnedStateOf } from "./usePinnedState";

const path = (value: string, extra: Partial<StateTransitionPath> = {}): StateTransitionPath => ({
  value,
  timestampMethod: "receiveTime",
  onPlaybackBar: true,
  ...extra,
});

const layoutWith = (hiddenPaths: StateTransitionPath[]) => ({
  layout: { panels: ["Tab!t"] },
  configById: {
    "Tab!t": {
      activeTabIdx: 0,
      tabs: [
        { title: "1", layout: { panels: ["StateTransitions!shown"] } },
        { title: "2", layout: { panels: ["StateTransitions!hidden"] } },
      ],
    },
    "StateTransitions!shown": {
      paths: [
        path("/b.mode", { onPlaybackBar: undefined }),
        path(""),
        path("/c.modes[:]", { arrayExpansion: "byIndex" }),
      ],
    },
    "StateTransitions!hidden": { paths: hiddenPaths },
    // Not in the layout any more
    "StateTransitions!closed": { paths: [path("/d.mode")] },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
});

describe("pinnedStateOf", () => {
  it("finds the pinned series in a hidden tab", () => {
    expect(pinnedStateOf(layoutWith([path("/a.mode")]))?.value).toBe("/a.mode");
  });

  it("takes only series that the bar can show, from panels in the layout", () => {
    expect(pinnedStateOf(layoutWith([]))).toBeUndefined();
  });
});
