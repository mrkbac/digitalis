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
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { act, renderHook } from "@testing-library/react";

import { MessagePipelineProvider } from "@digitalis/suite-base/components/MessagePipeline";
import FakePlayer from "@digitalis/suite-base/components/MessagePipeline/FakePlayer";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { MessageEvent, PlayerStateActiveData, Topic } from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import * as PanelAPI from ".";

describe("useDataSourceInfo", () => {
  const topics: Topic[] = [{ name: "/foo", schemaName: "Foo" }];
  const messages: MessageEvent[] = [
    {
      topic: "/foo",
      receiveTime: { sec: 1, nsec: 2 },
      message: {},
      schemaName: "foo",
      sizeInBytes: 0,
    },
    {
      topic: "/foo",
      receiveTime: { sec: 5, nsec: 6 },
      message: {},
      schemaName: "foo",
      sizeInBytes: 0,
    },
  ];
  const datatypes: RosDatatypes = new Map(
    Object.entries({
      Foo: { definitions: [] },
    }),
  );

  it("returns data from MessagePipelineContext", () => {
    const { result } = renderHook(() => PanelAPI.useDataSourceInfo(), {
      wrapper: ({ children }) => (
        <MockMessagePipelineProvider
          topics={topics}
          datatypes={datatypes}
          capabilities={["hello"]}
          messages={messages.slice(0, 1)}
          startTime={{ sec: 0, nsec: 1 }}
        >
          {children}
        </MockMessagePipelineProvider>
      ),
    });
    expect(result.current).toEqual<typeof result.current>({
      topics: [{ name: "/foo", schemaName: "Foo" }],
      services: [],
      datatypes: new Map(Object.entries({ Foo: { definitions: [] } })),
      capabilities: ["hello"],
      playerId: "1",
    });
  });

  it("doesn't re-render when the start time moves, as it does on a live connection", async () => {
    const player = new FakePlayer();
    const appConfiguration = makeMockAppConfiguration();
    const state = (startSec: number): PlayerStateActiveData => ({
      messages: [],
      topics,
      topicStats: new Map(),
      datatypes,
      startTime: { sec: startSec, nsec: 0 },
      endTime: { sec: startSec + 30, nsec: 0 },
      currentTime: { sec: startSec + 30, nsec: 0 },
      isPlaying: true,
      speed: 1,
      lastSeekTime: 0,
      totalBytesReceived: 0,
    });
    let renders = 0;
    renderHook(
      () => {
        renders++;
        return PanelAPI.useDataSourceInfo();
      },
      {
        wrapper: ({ children }) => (
          <AppConfigurationContext.Provider value={appConfiguration}>
            <MessagePipelineProvider player={player}>{children}</MessagePipelineProvider>
          </AppConfigurationContext.Provider>
        ),
      },
    );
    await act(async () => {
      await player.emit({ activeData: state(1) });
    });
    const rendersAfterFirstState = renders;
    await act(async () => {
      await player.emit({ activeData: state(2) });
    });
    expect(renders).toBe(rendersAfterFirstState);
  });

  it("doesn't change when messages change", () => {
    let currentMessages = messages.slice(0, 1);
    let currentTopics = topics;
    const capabilities = ["hello"];
    const startTime = { sec: 0, nsec: 1 };
    const { result, rerender } = renderHook(() => PanelAPI.useDataSourceInfo(), {
      wrapper: ({ children }) => (
        <MockMessagePipelineProvider
          topics={currentTopics}
          datatypes={datatypes}
          capabilities={capabilities}
          messages={currentMessages}
          startTime={startTime}
        >
          {children}
        </MockMessagePipelineProvider>
      ),
    });
    expect(result.current).toEqual<typeof result.current>({
      topics: [{ name: "/foo", schemaName: "Foo" }],
      services: [],
      datatypes: new Map(Object.entries({ Foo: { definitions: [] } })),
      capabilities: ["hello"],
      playerId: "1",
    });
    const firstResult = result.current;
    currentMessages = [messages[1]!];
    rerender();
    expect(result.current).toBe(firstResult);

    currentTopics = [...topics, { name: "/bar", schemaName: "Bar" }];
    rerender();
    expect(result.current).toEqual<typeof result.current>({
      topics: [
        { name: "/bar", schemaName: "Bar" },
        { name: "/foo", schemaName: "Foo" },
      ],
      services: [],
      datatypes: new Map(Object.entries({ Foo: { definitions: [] } })),
      capabilities: ["hello"],
      playerId: "1",
    });
  });
});
