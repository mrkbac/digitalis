// SPDX-License-Identifier: MPL-2.0

import type { FrameTransforms } from "@digitalis/message-path";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { stateReducer as pieChartReducer } from "../PieChart/utils/stateReducer";
import { initialState, stateReducer } from "./gaugeAndIndicatorStateReducer";

const transforms: FrameTransforms = {
  version: 1,
  // 10 m along x
  find: () => ({
    rows: [1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0],
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }),
};

const message: MessageEvent = {
  topic: "/a",
  schemaName: "a",
  receiveTime: { sec: 1, nsec: 0 },
  sizeInBytes: 0,
  message: { p: { x: 1, y: 2, z: 3 }, list: [{ x: 1, y: 2, z: 3 }] },
};

describe("a message that came before its transforms", () => {
  it("is shown by Gauge and Indicator once they are known", () => {
    let state = initialState({ path: '/a.p.@in("map").x' });
    state = stateReducer(state, { type: "frame", messages: [message] });
    expect(state.latestMatchingQueriedData).toBeUndefined();
    state = stateReducer(state, { type: "transforms", transforms });
    expect(state.latestMatchingQueriedData).toBe(11);
    expect(state.latestMessage).toBe(message);
  });

  it("is shown by Pie Chart once they are known", () => {
    let state = pieChartReducer(
      {
        path: "",
        parsedPath: undefined,
        latestMessage: undefined,
        latestMatchingQueriedData: undefined,
        error: undefined,
        pathParseError: undefined,
        transforms: undefined,
        topicArgs: new TopicArgIndex(),
      },
      { type: "path", path: '/a.list[:]{@in("map").x>10}.z' },
    );
    state = pieChartReducer(state, { type: "frame", messages: [message] });
    expect(state.latestMessage).toBeUndefined();
    state = pieChartReducer(state, { type: "transforms", transforms });
    expect(state.latestMatchingQueriedData).toEqual(new Float32Array([3]));
  });
});
