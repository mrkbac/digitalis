// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// SPDX-FileCopyrightText: Copyright (C) 2025 Takayuki Honda <takayuki.honda@tier4.jp>
// SPDX-License-Identifier: MPL-2.0

import type { Mock } from "vitest";

import { parseMessagePath } from "@digitalis/message-path";
import MessageEventBuilder from "@digitalis/suite-base/testing/builders/MessageEventBuilder";
import PieChartBuilder from "@digitalis/suite-base/testing/builders/PieChartBuilder";

import type { PieChartAction } from "../types";
import { stateReducer } from "./stateReducer";

vi.mock("@digitalis/message-path", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/message-path")>()),
  parseMessagePath: vi.fn(),
}));

describe("stateReducer path", () => {
  it("parses the new path and updates the state", () => {
    const parsedPath = { topicName: "test-topic", topicNameRepr: "test-topic", messagePath: [] };
    (parseMessagePath as Mock).mockReturnValue(parsedPath);

    const initialState = PieChartBuilder.pieChartState();
    const action: PieChartAction = { type: "path", path: "/new/path" };

    const newState = stateReducer(initialState, action);

    expect(newState.path).toBe("/new/path");
    expect(newState.parsedPath).toEqual(parsedPath);
    expect(newState.pathParseError).toBeUndefined();
  });
  it("sets pathParseError if the path contains variable filters or slices", () => {
    (parseMessagePath as Mock).mockReturnValue({
      topicName: "test",
      topicNameRepr: "test",
      messagePath: [{ type: "filter", value: { var: "something" } }],
    });

    const initialState = PieChartBuilder.pieChartState();
    const action: PieChartAction = { type: "path", path: "/test/filter" };

    const newState = stateReducer(initialState, action);

    expect(newState.path).toBe("/test/filter");
    expect(newState.parsedPath).not.toBeNull();
    expect(newState.pathParseError).toBe(
      "Message paths using variables are not currently supported",
    );
  });

  it("handles errors during path parsing", () => {
    (parseMessagePath as Mock).mockImplementation(() => {
      throw new Error("Parsing error");
    });

    const initialState = PieChartBuilder.pieChartState();
    const action: PieChartAction = { type: "path", path: "/error/path" };

    const newState = stateReducer(initialState, action);

    expect(newState.path).toBe("/error/path");
    expect(newState.parsedPath).toBeUndefined();
    expect(newState.error).toBeInstanceOf(Error);
    expect(newState.error?.message).toBe("Parsing error");
  });

  it("does not modify unrelated state properties", () => {
    const [message] = MessageEventBuilder.messageEvents();
    if (!message) {
      throw new Error("No message returned from messageEvents()");
    }
    message.topic = "test-topic";
    const initialState = PieChartBuilder.pieChartState({
      latestMessage: message,
    });
    const action: PieChartAction = { type: "path", path: "/new/path" };

    const newState = stateReducer(initialState, action);

    expect(newState.latestMessage).toEqual(initialState.latestMessage);
  });

  it("converts the latest message's values for the new path", async () => {
    const actual =
      await vi.importActual<typeof import("@digitalis/message-path")>("@digitalis/message-path");
    (parseMessagePath as Mock).mockImplementation(actual.parseMessagePath);
    const message = MessageEventBuilder.messageEvent({
      topic: "/t",
      message: { counts: new Uint32Array([2, 3]) },
    });
    const initialState = PieChartBuilder.pieChartState({ latestMessage: message });

    const newState = stateReducer(initialState, { type: "path", path: "/t.counts" });

    expect(newState.latestMatchingQueriedData).toEqual(new Float32Array([2, 3]));
    expect(newState.error).toBeUndefined();
  });

  it.each(["/t.items[:]{id==$id}.count * 2", "/t.counts[$i] * 2", "/t.count * $scale"])(
    "sets pathParseError for variables inside the expression %s",
    async (path) => {
      const actual =
        await vi.importActual<typeof import("@digitalis/message-path")>("@digitalis/message-path");
      (parseMessagePath as Mock).mockImplementation(actual.parseMessagePath);

      const state = stateReducer(PieChartBuilder.pieChartState(), { type: "path", path });

      expect(state.pathParseError).toBe(
        "Message paths using variables are not currently supported",
      );
    },
  );
});
