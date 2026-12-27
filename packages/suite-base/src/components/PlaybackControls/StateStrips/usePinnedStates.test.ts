// SPDX-License-Identifier: MPL-2.0

import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";

import { pinnedStatesOf } from "./usePinnedStates";

const path = (value: string, extra: Partial<StateTransitionPath> = {}): StateTransitionPath => ({
  value,
  timestampMethod: "receiveTime",
  onPlaybackBar: true,
  ...extra,
});

describe("pinnedStatesOf", () => {
  it("finds pinned series in hidden tabs, once each", () => {
    const pinned = pinnedStatesOf({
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
            path("/a.mode"),
            path("/b.mode", { onPlaybackBar: undefined }),
            path(""),
            path("/c.modes[:]", { arrayExpansion: "byIndex" }),
          ],
        },
        "StateTransitions!hidden": {
          paths: [path("/a.mode"), path("/a.mode", { condition: "> 1" })],
        },
        // Not in the layout any more
        "StateTransitions!closed": { paths: [path("/d.mode")] },
      },
      globalVariables: {},
      userNodes: {},
      playbackConfig: { speed: 1 },
    });
    expect(pinned.map(({ value, condition }) => [value, condition])).toEqual([
      ["/a.mode", undefined],
      ["/a.mode", "> 1"],
    ]);
  });
});
