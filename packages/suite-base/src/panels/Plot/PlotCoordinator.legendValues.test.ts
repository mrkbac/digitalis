// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { Mock } from "vitest";

import { makeComlinkWorkerMock } from "@digitalis/den/testing";
import PlayerBuilder from "@digitalis/suite-base/testing/builders/PlayerBuilder";
import PlotBuilder from "@digitalis/suite-base/testing/builders/PlotBuilder";
import type { Theme } from "@digitalis/theme";

import { OffscreenCanvasRenderer } from "./OffscreenCanvasRenderer";
import { PlotCoordinator } from "./PlotCoordinator";
import { TimestampDatasetsBuilder } from "./builders/TimestampDatasetsBuilder";
import { TimestampDatasetsBuilderImpl } from "./builders/TimestampDatasetsBuilderImpl";
import type { PlotPath } from "./utils/config";

vi.mock("./OffscreenCanvasRenderer");

Object.defineProperty(global, "Worker", {
  writable: true,
  value: makeComlinkWorkerMock(() => new TimestampDatasetsBuilderImpl()),
});

const event = (topic: string, sec: number, message: Record<string, unknown>) => ({
  topic,
  schemaName: "",
  sizeInBytes: 0,
  receiveTime: { sec, nsec: 0 },
  message: { header: { stamp: { sec, nsec: 0 } }, ...message },
});

describe("PlotCoordinator legend values while paused", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => {
      cleanup();
    });
  });

  const setup = () => {
    const renderer = new OffscreenCanvasRenderer({} as OffscreenCanvas, { name: "dark" } as Theme);
    (renderer.updateDatasets as Mock).mockResolvedValue({});
    const builder = new TimestampDatasetsBuilder();
    const coordinator = new PlotCoordinator(renderer, builder, vi.fn().mockReturnValue(vi.fn()));
    cleanups.push(() => {
      coordinator.destroy();
      builder.destroy();
    });
    const variables: Record<string, number> = {};
    const configure = (...paths: Partial<PlotPath>[]) => {
      coordinator.handleConfig(
        PlotBuilder.config({
          xAxisVal: "timestamp",
          paths: paths.map((path) => ({
            value: "/slow.x",
            enabled: true,
            timestampMethod: "receiveTime",
            ...path,
          })),
        }),
        "dark",
        { ...variables },
      );
    };
    const frame = (
      sec: number,
      messages: ReturnType<typeof event>[],
      lastMessages?: ReturnType<typeof event>[],
      lastSeekTime = 1,
    ) => {
      coordinator.handlePlayerState(
        PlayerBuilder.playerState({
          activeData: PlayerBuilder.activeData({
            startTime: { sec: 0, nsec: 0 },
            currentTime: { sec, nsec: 0 },
            endTime: { sec: 9, nsec: 0 },
            lastSeekTime,
            messages,
          }),
        }),
        lastMessages,
      );
    };
    return { coordinator, configure, frame, variables };
  };

  it("keeps the value when a series' time is switched and the frame lacks its topic", () => {
    // GIVEN a value from an earlier frame
    const { coordinator, configure, frame } = setup();
    const slow = event("/slow", 1, { x: 7 });
    configure({});
    frame(1, [slow]);
    frame(2, []);
    expect(coordinator.getCurrentValues()).toEqual([7]);

    // WHEN paused, switching to header stamp and back THEN the value stays
    for (const timestampMethod of ["headerStamp", "receiveTime"] as const) {
      configure({ timestampMethod });
      frame(2, [], [slow]);
      expect(coordinator.getCurrentValues()).toEqual([7]);
    }
  });

  it("shows no value for a time the messages lack, and the value again when switched back", () => {
    const { coordinator, configure, frame } = setup();
    const slow = event("/slow", 1, { x: 7, header: undefined });
    configure({});
    frame(1, [slow]);

    configure({ timestampMethod: "headerStamp" });
    frame(2, [], [slow]);
    expect(coordinator.getCurrentValues()[0]).toBeUndefined();

    configure({ timestampMethod: "receiveTime" });
    frame(2, [], [slow]);
    expect(coordinator.getCurrentValues()).toEqual([7]);
  });

  it("keeps a filtered value when the topic's last message does not match the filter", () => {
    const { coordinator, configure, frame } = setup();
    const value = "/slow{id==1}.x";
    configure({ value });
    frame(1, [event("/slow", 1, { id: 1, x: 7 })]);
    const other = event("/slow", 2, { id: 2, x: 8 });
    frame(2, [other]);

    configure({ value, timestampMethod: "headerStamp" });
    frame(2, [], [other]);
    expect(coordinator.getCurrentValues()).toEqual([7]);
  });

  it("shows no outdated value when smoothing is turned off again", () => {
    // GIVEN a filtered series that got a newer value while it was smoothed
    const { coordinator, configure, frame } = setup();
    const value = "/slow{id==1}.x";
    configure({ value });
    frame(1, [event("/slow", 1, { id: 1, x: 7 })]);
    configure({ value, smoothing: 5 });
    frame(5, [event("/slow", 5, { id: 1, x: 50 })]);
    const other = event("/slow", 6, { id: 2, x: 8 });
    frame(6, [other]);

    // WHEN smoothing is turned off while the topic's last message does not match
    configure({ value });
    frame(6, [], [other]);

    // THEN the value from before the smoothing does not come back
    expect(coordinator.getCurrentValues()[0]).toBeUndefined();
  });

  describe("reads the last matching message, not an older one", () => {
    const value = "/slow{id==1}.x";
    const first = event("/slow", 9, { id: 1, x: 7 });
    const other = event("/slow", 6, { id: 2, x: 8 });

    it("after the messages lacked the series' time", () => {
      const { coordinator, configure, frame } = setup();
      const unstamped = { id: 1, header: undefined };
      configure({ value }, { value });
      frame(1, [event("/slow", 1, { ...unstamped, x: 7 })]);
      configure({ value, timestampMethod: "headerStamp" }, { value });
      frame(5, [event("/slow", 5, { ...unstamped, x: 50 })]);
      frame(6, [other]);
      configure({ value }, { value });
      frame(6, [], [other]);
      expect(coordinator.getCurrentValues()).toEqual([50, 50]);
    });

    it("after header stamps arrived out of order", () => {
      const { coordinator, configure, frame } = setup();
      configure({ value, timestampMethod: "headerStamp" });
      frame(1, [first]);
      frame(5, [event("/slow", 5, { id: 1, x: 50 })]);
      expect(coordinator.getCurrentValues()).toEqual([7]);
      frame(6, [other]);
      configure({ value });
      frame(6, [], [other]);
      expect(coordinator.getCurrentValues()).toEqual([50]);
    });

    it("and none after a variable in the filter was changed and changed back", () => {
      const { coordinator, configure, frame, variables } = setup();
      const path = { value: "/slow{id==$id}.x" };
      variables.id = 1;
      configure(path);
      frame(1, [event("/slow", 1, { id: 1, x: 7 })]);
      expect(coordinator.getCurrentValues()).toEqual([7]);
      variables.id = 3;
      configure(path);
      frame(5, [event("/slow", 5, { id: 1, x: 50 })]);
      frame(6, [other]);
      variables.id = 1;
      configure(path);
      frame(6, [], [other]);
      expect(coordinator.getCurrentValues()[0]).toBeUndefined();
    });
  });

  it("shows no value from before a seek", () => {
    const { coordinator, configure, frame } = setup();
    const value = "/slow{id==1}.x";
    configure({ value });
    frame(5, [event("/slow", 5, { id: 1, x: 7 })]);
    const other = event("/slow", 2, { id: 2, x: 8 });
    frame(2, [other], undefined, 2);

    configure({ value, timestampMethod: "headerStamp" });
    frame(2, [other], [other], 2);
    expect(coordinator.getCurrentValues()[0]).toBeUndefined();
  });

  it("shows values of an edited path, an added series and a new coordinator right away", () => {
    // GIVEN a fresh coordinator, as after a change of the x-axis or the theme
    const { coordinator, configure, frame } = setup();
    const slow = event("/slow", 1, { x: 7, y: 8 });
    configure({});
    frame(2, [], [slow]);
    expect(coordinator.getCurrentValues()).toEqual([7]);

    // WHEN the path is edited and a series added
    configure({ value: "/slow.y" }, { value: "/slow.x" });
    frame(2, [], [slow]);
    expect(coordinator.getCurrentValues()).toEqual([8, 7]);
  });

  it("does not replace a value that is known with an older message", () => {
    const { coordinator, configure, frame } = setup();
    configure({});
    frame(2, [event("/slow", 2, { x: 9 })]);
    configure({ color: "#ff0000" });
    frame(2, [], [event("/slow", 1, { x: 7 })]);
    expect(coordinator.getCurrentValues()).toEqual([9]);
  });
});
