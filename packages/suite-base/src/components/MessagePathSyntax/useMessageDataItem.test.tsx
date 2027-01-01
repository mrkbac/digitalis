/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";

import {
  ContextInternal,
  type MessagePipelineContext,
} from "@digitalis/suite-base/components/MessagePipeline";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { createMessagePipelineStore } from "@digitalis/suite-base/components/MessagePipeline/store";
import { MessageEvent, Topic } from "@digitalis/suite-base/players/types";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import type { Options } from "./types";
import { useMessageDataItem } from "./useMessageDataItem";

const topics: Topic[] = [{ name: "/topic", schemaName: "datatype" }];
const datatypes: RosDatatypes = new Map(
  Object.entries({
    datatype: {
      definitions: [{ name: "value", type: "uint32", isArray: false, isComplex: false }],
    },
  }),
);
const fixtureMessages: MessageEvent[] = [
  {
    topic: "/topic",
    receiveTime: { sec: 0, nsec: 0 },
    message: { value: 0 },
    schemaName: "datatype",
    sizeInBytes: 0,
  },
  {
    topic: "/topic",
    receiveTime: { sec: 1, nsec: 0 },
    message: { value: 1 },
    schemaName: "datatype",
    sizeInBytes: 0,
  },
  {
    topic: "/topic",
    receiveTime: { sec: 2, nsec: 0 },
    message: { value: 2 },
    schemaName: "datatype",
    sizeInBytes: 0,
  },
];

describe("useMessageDataItem", () => {
  it("returns empty array by default", async () => {
    const { result } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "/topic.value" },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider topics={topics} datatypes={datatypes}>
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    expect(result.current).toEqual([]);
  });

  it("gives a path without a topic its value, without messages", () => {
    const { result } = renderHook(() => useMessageDataItem("[1, 2]", { historySize: 2 }), {
      wrapper: ({ children }) => (
        <MockCurrentLayoutProvider>
          <MockMessagePipelineProvider topics={topics} datatypes={datatypes}>
            {children}
          </MockMessagePipelineProvider>
        </MockCurrentLayoutProvider>
      ),
    });
    const queriedData = [{ path: "[1, 2]", value: [1n, 2n], constantName: undefined }];
    expect(result.current.map((item) => item.queriedData)).toEqual([queriedData, queriedData]);
  });

  it("has no value once a path without a topic has none", () => {
    const { result, rerender } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "/topic.value" },
      wrapper: ({ children }) => (
        <MockCurrentLayoutProvider>
          <MockMessagePipelineProvider
            messages={fixtureMessages}
            topics={topics}
            datatypes={datatypes}
          >
            {children}
          </MockMessagePipelineProvider>
        </MockCurrentLayoutProvider>
      ),
    });
    rerender({ path: "2" });
    expect(result.current).toHaveLength(1);
    rerender({ path: "$unset" });
    expect(result.current).toEqual([]);
  });

  it("uses the latest message", async () => {
    let messages = [fixtureMessages[0]!];
    const { result, rerender } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "/topic.value" },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider messages={messages} topics={topics} datatypes={datatypes}>
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    expect(result.current).toEqual([
      { messageEvent: fixtureMessages[0], queriedData: [{ path: "/topic.value", value: 0 }] },
    ]);

    messages = [fixtureMessages[1]!, fixtureMessages[2]!];
    rerender({ path: "/topic.value" });
    expect(result.current).toEqual([
      { messageEvent: fixtureMessages[2], queriedData: [{ path: "/topic.value", value: 2 }] },
    ]);
  });

  it("only keeps messages that match the path", async () => {
    const { result } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "/topic{value==1}.value" },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={fixtureMessages}
              topics={topics}
              datatypes={datatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[1],
        queriedData: [{ path: "/topic{value==1}.value", value: 1 }],
      },
    ]);
  });

  it("changing the path gives the new queriedData from the message", async () => {
    const { result, rerender } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "/topic{value==1}.value" },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={fixtureMessages}
              topics={topics}
              datatypes={datatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });

    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[1],
        queriedData: [{ path: "/topic{value==1}.value", value: 1 }],
      },
    ]);
    rerender({ path: "/topic{value==1}" });
    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[1],
        queriedData: [{ path: "/topic{value==1}", value: fixtureMessages[1]?.message }],
      },
    ]);
  });

  it("restores previously received message when topics and datatypes becomes available", async () => {
    const initialProps = {
      path: "/topic{value==2}.value",
    };
    let rosDatatypes = new Map();
    let rosTopics = [] as Topic[];
    const { result, rerender } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps,
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={fixtureMessages}
              topics={rosTopics}
              datatypes={rosDatatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });

    expect(result.current).toEqual([]);
    rosDatatypes = datatypes;
    rosTopics = topics;
    rerender({ path: "/topic{value==2}.value" });
    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[2],
        queriedData: [{ path: "/topic{value==2}.value", value: 2 }],
      },
    ]);
  });

  it("clears previous messages on topic change", async () => {
    const { result, rerender } = renderHook(
      ({ path }) => useMessageDataItem(path, { historySize: 2 }),
      {
        initialProps: { path: "/topic.value" },
        wrapper({ children }) {
          return (
            <MockCurrentLayoutProvider>
              <MockMessagePipelineProvider
                messages={fixtureMessages}
                topics={topics}
                datatypes={datatypes}
              >
                {children}
              </MockMessagePipelineProvider>
            </MockCurrentLayoutProvider>
          );
        },
      },
    );
    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[1],
        queriedData: [{ path: "/topic.value", value: 1 }],
      },
      {
        messageEvent: fixtureMessages[2],
        queriedData: [{ path: "/topic.value", value: 2 }],
      },
    ]);

    rerender({ path: "/other_topic" });

    expect(result.current).toEqual([]);
  });

  it("shows a message that arrives while the path is still changing", async () => {
    // The reducer of the old path sees the message first: the new path is not rendered yet
    const store = createMessagePipelineStore({
      promisesToWaitForRef: { current: [] },
      initialPlayer: undefined,
    });
    const setPublic = (values: Partial<MessagePipelineContext>) => {
      store.setState((state) => ({ public: { ...state.public, ...values } }));
    };
    setPublic({ sortedTopics: topics, datatypes });
    const { result, rerender } = renderHook(({ path }) => useMessageDataItem(path), {
      initialProps: { path: "" },
      wrapper: ({ children }) => (
        <MockCurrentLayoutProvider>
          <ContextInternal.Provider value={store}>{children}</ContextInternal.Provider>
        </MockCurrentLayoutProvider>
      ),
    });
    const events = [fixtureMessages[0]!];
    act(() => {
      setPublic({
        messageEventsBySubscriberId: { get: () => events } as unknown as Map<
          string,
          MessageEvent[]
        >,
      });
    });

    rerender({ path: "/topic.value" });

    expect(result.current.map(({ messageEvent }) => messageEvent)).toEqual(events);
  });

  it("keeps a history", async () => {
    const { result } = renderHook(({ path }) => useMessageDataItem(path, { historySize: 2 }), {
      initialProps: { path: "/topic.value" },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={fixtureMessages}
              topics={topics}
              datatypes={datatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    expect(result.current).toEqual([
      {
        messageEvent: fixtureMessages[1],
        queriedData: [{ path: "/topic.value", value: 1 }],
      },
      {
        messageEvent: fixtureMessages[2],
        queriedData: [{ path: "/topic.value", value: 2 }],
      },
    ]);
  });
});

describe("samplingMode", () => {
  // Given
  const samplingRequest = { mode: "latest-per-render-tick" as const };
  const setSubscriptions: Mock = vi.fn();
  const topic = `/${BasicBuilder.string()}`;
  const field = BasicBuilder.string();
  const path = `${topic}.${field}`;
  const samplingTopics: Topic[] = [{ name: topic, schemaName: "datatype" }];
  const samplingDatatypes: RosDatatypes = new Map(
    Object.entries({
      datatype: {
        definitions: [{ name: field, type: "uint32", isArray: false, isComplex: false }],
      },
    }),
  );

  beforeEach(() => {
    setSubscriptions.mockClear();
  });

  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <MockCurrentLayoutProvider>
        <MockMessagePipelineProvider
          topics={samplingTopics}
          datatypes={samplingDatatypes}
          setSubscriptions={setSubscriptions}
        >
          {children}
        </MockMessagePipelineProvider>
      </MockCurrentLayoutProvider>
    );
  }
  it("passes samplingRequest to subscriptions when provided", async () => {
    // When
    renderHook(
      ({ sampling }) => {
        const options: Options = { samplingRequest: sampling };
        return useMessageDataItem(path, options);
      },
      {
        initialProps: { sampling: samplingRequest },
        wrapper: Wrapper,
      },
    );
    // Then
    await waitFor(() => {
      expect(setSubscriptions).toHaveBeenCalled();
    });
    expect(setSubscriptions).toHaveBeenLastCalledWith(expect.any(String), [
      {
        topic,
        preloadType: "partial",
        fields: [field],
        samplingRequest,
      },
    ]);
  });

  it("removes samplingRequest from subscriptions when it is unset", async () => {
    // When
    const { rerender } = renderHook<unknown, { sampling: typeof samplingRequest | undefined }>(
      ({ sampling }) => {
        const options: Options = { samplingRequest: sampling };
        return useMessageDataItem(path, options);
      },
      {
        initialProps: { sampling: samplingRequest },
        wrapper: Wrapper,
      },
    );
    rerender({ sampling: undefined });
    // Then
    await waitFor(() => {
      expect(setSubscriptions).toHaveBeenLastCalledWith(expect.any(String), [
        {
          topic,
          preloadType: "partial",
          fields: [field],
        },
      ]);
    });
  });

  it("keeps the matched message and its other-topic value through frames of only that topic", () => {
    const at = (name: string, sec: number, data: number): MessageEvent => ({
      topic: name,
      receiveTime: { sec, nsec: 0 },
      message: { data },
      schemaName: "num",
      sizeInBytes: 0,
    });
    const numTopics: Topic[] = [
      { name: "/a", schemaName: "num" },
      { name: "/b", schemaName: "num" },
    ];
    const numDatatypes: RosDatatypes = new Map([
      [
        "num",
        { definitions: [{ name: "data", type: "float64", isArray: false, isComplex: false }] },
      ],
    ]);
    let messages: MessageEvent[] = [];
    const argPath = "/a.data.@sub(/b.data)";
    const { result, rerender } = renderHook(({ hookPath }) => useMessageDataItem(hookPath), {
      initialProps: { hookPath: argPath },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={messages}
              topics={numTopics}
              datatypes={numDatatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    const values = () => result.current.map(({ queriedData }) => queriedData[0]?.value);
    for (const frame of [at("/b", 1, 1), at("/a", 2, 10), at("/b", 3, 3), at("/b", 4, 4)]) {
      messages = [frame];
      rerender({ hookPath: argPath });
    }
    expect(values()).toEqual([9]);

    // Evaluated again on the kept /a message, which pairs with /b at 1
    rerender({ hookPath: `${argPath}.@abs` });
    expect(values()).toEqual([9]);
  });

  it("keeps the other-topic values of every message in the kept batch", () => {
    const at = (name: string, sec: number, data: number): MessageEvent => ({
      topic: name,
      receiveTime: { sec, nsec: 0 },
      message: { data },
      schemaName: "num",
      sizeInBytes: 0,
    });
    const numTopics: Topic[] = [
      { name: "/a", schemaName: "num" },
      { name: "/b", schemaName: "num" },
    ];
    const numDatatypes: RosDatatypes = new Map([
      [
        "num",
        { definitions: [{ name: "data", type: "float64", isArray: false, isComplex: false }] },
      ],
    ]);
    let messages: MessageEvent[] = [];
    const argPath = "/a.data.@sub(/b.data)";
    const { result, rerender } = renderHook(({ hookPath }) => useMessageDataItem(hookPath), {
      initialProps: { hookPath: argPath },
      wrapper({ children }) {
        return (
          <MockCurrentLayoutProvider>
            <MockMessagePipelineProvider
              messages={messages}
              topics={numTopics}
              datatypes={numDatatypes}
            >
              {children}
            </MockMessagePipelineProvider>
          </MockCurrentLayoutProvider>
        );
      },
    });
    const values = () => result.current.map(({ queriedData }) => queriedData[0]?.value);
    for (const frame of [
      [at("/b", 1, 1)],
      [at("/a", 2, 10), at("/b", 3, 3), at("/a", 4, 10)],
      [at("/b", 5, 5)],
    ]) {
      messages = frame;
      rerender({ hookPath: argPath });
    }
    expect(values()).toEqual([7]);

    // Evaluated again on the kept batch: /a at 4 still pairs with /b at 3
    rerender({ hookPath: `${argPath}.@abs` });
    expect(values()).toEqual([7]);
  });
});
