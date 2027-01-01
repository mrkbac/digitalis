// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";
import { TopicArgIndex } from "@digitalis/suite-base/components/MessagePathSyntax/TopicArgIndex";
import { GaugeAndIndicatorState } from "@digitalis/suite-base/panels/shared/types";

import { initialState, stateReducer } from "./gaugeAndIndicatorStateReducer";

const message = (): MessageEvent => ({
  topic: "/data",
  schemaName: "Data",
  receiveTime: { sec: 0, nsec: 0 },
  sizeInBytes: 0,
  message: { items: [10, 20, 30] },
});

describe("stateReducer with $variables", () => {
  it("applies variable changes made after the path was set", () => {
    let state: GaugeAndIndicatorState = {
      globalVariables: undefined,
      transforms: undefined,
      path: "",
      parsedPath: undefined,
      latestMessage: undefined,
      latestMatchingQueriedData: undefined,
      error: undefined,
      topicArgs: new TopicArgIndex(),
    };
    // Path is set at mount, before any variables arrive
    state = stateReducer(state, { type: "path", path: "/data.items[$i]" });
    state = stateReducer(state, { type: "updateGlobalVariables", globalVariables: { i: 1 } });
    state = stateReducer(state, { type: "frame", messages: [message()] });
    expect(state.latestMatchingQueriedData).toBe(20);

    // A later variable change re-evaluates the last message without waiting for a new one
    state = stateReducer(state, { type: "updateGlobalVariables", globalVariables: { i: 2 } });
    expect(state.latestMatchingQueriedData).toBe(30);
  });
});

describe("stateReducer with another topic's field as a modifier argument", () => {
  it("pairs each message with the other topic's value received last", () => {
    const at = (topic: string, sec: number, data: number): MessageEvent => ({
      topic,
      schemaName: "Data",
      receiveTime: { sec, nsec: 0 },
      sizeInBytes: 0,
      message: { data },
    });
    let state = initialState({ path: "/a.data.@sub(/b.data)" });
    state = stateReducer(state, { type: "frame", messages: [at("/a", 1, 10)] });
    // Nothing from /b yet: no value
    expect(state.latestMatchingQueriedData).toBeUndefined();
    state = stateReducer(state, { type: "frame", messages: [at("/b", 2, 3), at("/a", 3, 10)] });
    expect(state.latestMatchingQueriedData).toBe(7);
    state = stateReducer(state, { type: "frame", messages: [at("/a", 4, 20)] });
    expect(state.latestMatchingQueriedData).toBe(17);
  });

  it("keeps the value the kept message pairs with through frames without it", () => {
    const at = (topic: string, sec: number, data: number): MessageEvent => ({
      topic,
      schemaName: "Data",
      receiveTime: { sec, nsec: 0 },
      sizeInBytes: 0,
      message: { data, items: [data] },
    });
    let state = initialState({ path: "/a.data.@sub(/b.data)" });
    state = stateReducer(state, { type: "frame", messages: [at("/b", 1, 1)] });
    state = stateReducer(state, { type: "frame", messages: [at("/a", 2, 10)] });
    state = stateReducer(state, { type: "frame", messages: [at("/b", 3, 3)] });
    state = stateReducer(state, { type: "frame", messages: [at("/b", 4, 4)] });
    // The path is evaluated again on the kept /a message, which pairs with /b at 1
    state = stateReducer(state, { type: "path", path: "/a.data.@sub(/b.data).@abs" });
    expect(state.latestMatchingQueriedData).toBe(9);
  });
});

describe("stateReducer with a path that reads no topic", () => {
  it("has its value without a message, also after a seek", () => {
    let state = initialState({ path: "" });
    state = stateReducer(state, { type: "path", path: "$limit * 2" });
    expect(state.latestMatchingQueriedData).toBeUndefined();
    state = stateReducer(state, { type: "updateGlobalVariables", globalVariables: { limit: 4 } });
    expect(state.latestMatchingQueriedData).toBe(8);
    state = stateReducer(state, { type: "frame", messages: [message()] });
    state = stateReducer(state, { type: "seek" });
    expect(state.latestMatchingQueriedData).toBe(8);
  });
});

it("keeps the error of a path without a topic over frames", () => {
  const withPath = stateReducer(initialState({ path: "" }), { type: "path", path: "[1, 2][:]" });
  expect(withPath.error?.message).toBe("Message path produced multiple results");
  expect(stateReducer(withPath, { type: "frame", messages: [] }).error).toBe(withPath.error);
});
