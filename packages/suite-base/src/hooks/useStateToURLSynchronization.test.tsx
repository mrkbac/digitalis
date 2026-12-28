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
import { ReactNode } from "react";
import type { Mock } from "vitest";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { useEvents } from "@digitalis/suite-base/context/EventsContext";
import PlayerSelectionContext, {
  IDataSourceFactory,
  PlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useStateToURLSynchronization } from "@digitalis/suite-base/hooks/useStateToURLSynchronization";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext");
vi.mock("@digitalis/suite-base/components/MessagePipeline");

function selectionWith(source: Pick<IDataSourceFactory, "id" | "type">): PlayerSelection {
  return {
    selectSource: vi.fn().mockResolvedValue(true),
    closeSource: vi.fn(),
    selectRecent: vi.fn(),
    removeRecent: vi.fn(),
    togglePinRecent: vi.fn(),
    clearRecents: vi.fn(),
    recentSources: [],
    availableSources: [{ ...source, displayName: source.id, initialize: () => undefined }],
  };
}

describe("useStateToURLSynchronization", () => {
  it("updates the url with a stable source & player state", () => {
    const spy = vi.spyOn(window.history, "replaceState");

    (useMessagePipeline as Mock).mockImplementation((selector) =>
      selector({
        playerState: {
          activeData: {
            currentTime: { sec: 1, nsec: 1 },
          },
          capabilities: ["playbackControl"],
          urlState: {
            sourceId: "test-source",
            parameters: { a: "one", b: "two" },
          },
        },
      }),
    );

    const wrapper = ({ children }: { children: ReactNode }) => (
      <EventsProvider>{children}</EventsProvider>
    );

    const { rerender } = renderHook(useStateToURLSynchronization, { wrapper });

    expect(spy).toHaveBeenCalledWith(
      undefined,
      "",
      "http://localhost/?time=1970-01-01T00:00:01.000000001Z",
    );
    expect(spy).toHaveBeenLastCalledWith(
      undefined,
      "",
      "http://localhost/?ds=test-source&ds.a=one&ds.b=two&time=1970-01-01T00:00:01.000000001Z",
    );

    (useMessagePipeline as Mock).mockImplementation((selector) =>
      selector({
        playerState: {
          activeData: {
            currentTime: { sec: 10, nsec: 10 },
          },
          capabilities: ["playbackControl"],
          urlState: {
            sourceId: "test-source2",
            parameters: { b: "two", c: "three" },
          },
        },
      }),
    );
    rerender();
    expect(spy).toHaveBeenLastCalledWith(
      undefined,
      "",
      "http://localhost/?ds=test-source2&ds.b=two&ds.c=three&time=1970-01-01T00:00:01.000000001Z",
    );
  });

  it("keeps a data-source url with its own query string intact", () => {
    const signed =
      "https://example.com/bucket/example.mcap?X-Amz-Credential=key%2F20260101%2Fus-east-1" +
      "&X-Amz-Expires=3600&X-Amz-Signature=deadbeef";
    const spy = vi.spyOn(window.history, "replaceState");

    (useMessagePipeline as Mock).mockImplementation((selector) =>
      selector({
        playerState: {
          activeData: { currentTime: { sec: 1, nsec: 1 } },
          capabilities: ["playbackControl"],
          urlState: { sourceId: "remote-file", parameters: { url: signed } },
        },
      }),
    );

    const wrapper = ({ children }: { children: ReactNode }) => (
      <EventsProvider>{children}</EventsProvider>
    );
    renderHook(useStateToURLSynchronization, { wrapper });

    const written = new URL(spy.mock.calls[spy.mock.calls.length - 1]![2] as string);
    expect(written.searchParams.get("ds.url")).toBe(signed);
    expect(written.searchParams.get("X-Amz-Signature")).toBeNull();
  });

  it("leaves ds out of the url for a local file, which a reload can't reopen from the url", () => {
    window.history.replaceState(undefined, "", "/?ds=mcap-local-file");
    const spy = vi.spyOn(window.history, "replaceState");

    (useMessagePipeline as Mock).mockImplementation((selector) =>
      selector({
        playerState: {
          activeData: { currentTime: { sec: 1, nsec: 1 } },
          capabilities: ["playbackControl"],
          urlState: { sourceId: "mcap-local-file", parameters: undefined },
        },
      }),
    );

    const selection = selectionWith({ id: "mcap-local-file", type: "file" });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PlayerSelectionContext.Provider value={selection}>
        <EventsProvider>{children}</EventsProvider>
      </PlayerSelectionContext.Provider>
    );
    renderHook(useStateToURLSynchronization, { wrapper });

    const written = new URL(spy.mock.calls[spy.mock.calls.length - 1]![2] as string);
    expect(written.searchParams.has("ds")).toBe(false);
  });
  it("keeps ds for a connection without url parameters, which reopens from its id", () => {
    const spy = vi.spyOn(window.history, "replaceState");
    (useMessagePipeline as Mock).mockImplementation((selector) =>
      selector({
        playerState: {
          capabilities: [],
          urlState: { sourceId: "example-device", parameters: undefined },
        },
      }),
    );
    const selection = selectionWith({ id: "example-device", type: "connection" });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PlayerSelectionContext.Provider value={selection}>
        <EventsProvider>{children}</EventsProvider>
      </PlayerSelectionContext.Provider>
    );
    renderHook(useStateToURLSynchronization, { wrapper });

    const written = new URL(spy.mock.calls[spy.mock.calls.length - 1]![2] as string);
    expect(written.searchParams.get("ds")).toBe("example-device");
  });
  it.each([
    ["no player yet", { capabilities: [] }],
    [
      "a recording still loading",
      { capabilities: ["playbackControl"], urlState: { sourceId: "remote-file", parameters: {} } },
    ],
  ])("keeps the url time while there is %s", (_name, playerState) => {
    window.history.replaceState(undefined, "", "/?time=2024-01-01T00:00:00.000000000Z");
    (useMessagePipeline as Mock).mockImplementation((selector) => selector({ playerState }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <EventsProvider>{children}</EventsProvider>
    );
    renderHook(useStateToURLSynchronization, { wrapper });

    expect(new URL(window.location.href).searchParams.get("time")).toBe(
      "2024-01-01T00:00:00.000000000Z",
    );
  });

  it("writes the selected event only now and then while it changes fast", () => {
    vi.useFakeTimers();
    try {
      (useMessagePipeline as Mock).mockImplementation((selector) =>
        selector({
          playerState: { capabilities: [], urlState: { sourceId: "remote-file", parameters: {} } },
        }),
      );
      const { result } = renderHook(
        () => {
          useStateToURLSynchronization();
          return useEvents((store) => store.selectEvent);
        },
        { wrapper: ({ children }) => <EventsProvider>{children}</EventsProvider> },
      );
      const spy = vi.spyOn(window.history, "replaceState");
      spy.mockClear();
      for (let i = 0; i < 200; i++) {
        act(() => {
          result.current(`event${i}`);
          vi.advanceTimersByTime(10);
        });
      }
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(spy.mock.calls.length).toBeLessThanOrEqual(5);
      expect(new URL(window.location.href).searchParams.get("ds.eventId")).toBe("event199");
    } finally {
      vi.useRealTimers();
    }
  });
});
