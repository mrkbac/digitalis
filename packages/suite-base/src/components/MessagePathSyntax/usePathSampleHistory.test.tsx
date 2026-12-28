/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";
import { PropsWithChildren } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { MessageEvent, Topic } from "@digitalis/suite-base/players/types";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { usePathSampleHistory } from "./usePathSampleHistory";

const topics: Topic[] = [{ name: "/state", schemaName: "test/State" }];
const datatypes: RosDatatypes = new Map([
  ["test/State", { definitions: [{ name: "mode", type: "int32" }] }],
]);

const message = (mode: number, sec: number): MessageEvent => ({
  topic: "/state",
  schemaName: "test/State",
  receiveTime: { sec, nsec: 0 },
  sizeInBytes: 0,
  message: { mode },
});

function setup(
  historySize: number,
  path = "/state.mode",
  capabilities: string[] = [],
  start = { sec: 0, nsec: 0 },
) {
  let messages: MessageEvent[] = [];
  const setSubscriptions = vi.fn();
  let lastSeekTime = 1;
  let endTime = { sec: 0, nsec: 0 };
  const wrapper = ({ children }: PropsWithChildren) => (
    <MockCurrentLayoutProvider>
      <MockMessagePipelineProvider
        topics={topics}
        datatypes={datatypes}
        messages={messages}
        activeData={{ lastSeekTime, endTime, currentTime: messages.at(-1)?.receiveTime ?? start }}
        capabilities={capabilities}
        setSubscriptions={setSubscriptions}
      >
        {children}
      </MockMessagePipelineProvider>
    </MockCurrentLayoutProvider>
  );
  const hook = renderHook(
    () => ({
      history: usePathSampleHistory([path], historySize),
      setGlobalVariables: useGlobalVariables().setGlobalVariables,
    }),
    { wrapper },
  );
  const values = () => hook.result.current.history[path]?.toArray().map((sample) => sample.value);
  return {
    values,
    hook,
    setSubscriptions,
    send: (...next: MessageEvent[]) => {
      messages = next;
      endTime = next.at(-1)!.receiveTime;
      hook.rerender();
    },
    seek: (replayed: MessageEvent[] = [], end = endTime) => {
      lastSeekTime++;
      messages = replayed;
      endTime = end;
      hook.rerender();
    },
  };
}

describe("usePathSampleHistory", () => {
  it("keeps the decoded values, not the messages", () => {
    const { send, values, hook } = setup(10);
    send(message(1, 1));
    send(message(2, 2), message(3, 3));

    expect(values()).toEqual([1, 2, 3]);
    const last = hook.result.current.history["/state.mode"]?.at(2);
    expect(last).toEqual({
      receiveTime: { sec: 3, nsec: 0 },
      headerStamp: undefined,
      count: 1,
      value: 3,
      constantName: undefined,
    });
    expect(last).not.toHaveProperty("messageEvent");
  });

  it("thins a long history instead of dropping its start", () => {
    const { send, values } = setup(8);
    for (let i = 0; i < 40; i++) {
      send(message(i, i));
    }
    const kept = values() ?? [];
    expect(kept.length).toBeLessThanOrEqual(8);
    expect(kept[0]).toBe(0);
    expect(kept.at(-1)).toBe(39);
  });

  it("starts over after a seek", () => {
    const { send, seek, values } = setup(10);
    send(message(1, 1));
    seek();
    expect(values()).toEqual([]);
  });

  it("keeps what a live source sent when it is scrolled back and played again", () => {
    const { send, seek, values } = setup(10, undefined, [
      PLAYER_CAPABILITIES.playbackControl,
      PLAYER_CAPABILITIES.liveHistory,
    ]);
    send(message(1, 1), message(2, 2), message(3, 3));

    seek([message(1, 1)]);
    expect(values()).toEqual([1, 2, 3]);
    send(message(2, 2), message(3, 3), message(4, 4));
    expect(values()).toEqual([1, 2, 3, 4]);

    // The source's clock starts over: the old samples are from another run
    seek([message(9, 0)], { sec: 0, nsec: 0 });
    expect(values()).toEqual([9]);
  });

  it("reads what a live source sent before the path was added when it is scrolled back", () => {
    const { send, seek, values } = setup(
      10,
      undefined,
      [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory],
      { sec: 5, nsec: 0 },
    );
    send(message(5, 5));

    seek([message(1, 1)]);
    send(message(2, 2), message(3, 3));
    expect(values()).toEqual([1, 2, 3]);

    // From now on that is the start: nothing is lost or doubled
    send(message(5, 5), message(6, 6));
    seek([message(2, 2)]);
    send(message(3, 3), message(5, 5), message(6, 6), message(7, 7));
    expect(values()).toEqual([1, 2, 3, 5, 6, 7]);
  });

  it("has no lasting gap when a live source goes back to live before all was played again", () => {
    const { send, seek, values } = setup(
      10,
      undefined,
      [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory],
      { sec: 5, nsec: 0 },
    );
    send(message(5, 5), message(6, 6), message(7, 7));
    seek([message(1, 1)]);
    expect(values()).toEqual([1]);

    // Back to live: the source doesn't send again what it skips
    seek([message(8, 8)], { sec: 8, nsec: 0 });
    seek([message(5, 5)]);
    send(message(6, 6), message(7, 7), message(8, 8));

    expect(values()).toEqual([5, 6, 7, 8]);
  });

  it("keeps the header of field-projected messages for header stamps", () => {
    const { setSubscriptions } = setup(10);
    expect(setSubscriptions).toHaveBeenLastCalledWith(expect.any(String), [
      expect.objectContaining({ topic: "/state", fields: ["mode", "header"] }),
    ]);
  });

  it.each(["min", "min-mode"])("starts paths using variables over when $%s changes", (name) => {
    const { send, values, hook } = setup(10, "/state{mode>$" + name + "}.mode");
    act(() => {
      hook.result.current.setGlobalVariables({ [name]: 0 });
    });
    send(message(1, 1), message(2, 2));
    expect(values()).toEqual([1, 2]);

    act(() => {
      hook.result.current.setGlobalVariables({ [name]: 1 });
    });
    send(message(3, 3));
    expect(values()).toEqual([3]);
  });

  it("keeps the history of a variable path when another variable changes", () => {
    const { send, values, hook } = setup(10, "/state{mode>$min}.mode");
    act(() => {
      hook.result.current.setGlobalVariables({ min: 0 });
    });
    send(message(1, 1), message(2, 2));

    act(() => {
      hook.result.current.setGlobalVariables({ selected: "other" });
    });
    send(message(3, 3));
    expect(values()).toEqual([1, 2, 3]);
  });

  it("keeps the history when a variable named only inside a quoted literal changes", () => {
    const { send, values, hook } = setup(10, "/state{mode!='$min'}.mode");
    send(message(1, 1), message(2, 2));

    act(() => {
      hook.result.current.setGlobalVariables({ min: 5 });
    });
    send(message(3, 3));
    expect(values()).toEqual([1, 2, 3]);
  });

  it("filters by a boolean variable", () => {
    const { send, values, hook } = setup(10, "/state{mode==$on}.mode");
    act(() => {
      hook.result.current.setGlobalVariables({ on: true });
    });
    send(message(0, 1), message(1, 2));
    // `mode == true` holds for 1 only; the other message has no value
    expect(values()).toEqual([undefined, 1]);
  });

  it("rejects an unbounded history", () => {
    expect(() => setup(Infinity)).toThrow(RangeError);
  });
});
