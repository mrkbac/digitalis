// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { Theme } from "@mui/material";
import type { Mock } from "vitest";

import { makeComlinkWorkerMock } from "@digitalis/den/testing";
import PlayerBuilder from "@digitalis/suite-base/testing/builders/PlayerBuilder";
import PlotBuilder from "@digitalis/suite-base/testing/builders/PlotBuilder";

import { OffscreenCanvasRenderer } from "./OffscreenCanvasRenderer";
import { PlotCoordinator } from "./PlotCoordinator";
import { TimestampDatasetsBuilder } from "./builders/TimestampDatasetsBuilder";
import { TimestampDatasetsBuilderImpl } from "./builders/TimestampDatasetsBuilderImpl";

vi.mock("./OffscreenCanvasRenderer");

Object.defineProperty(global, "Worker", {
  writable: true,
  value: makeComlinkWorkerMock(() => new TimestampDatasetsBuilderImpl()),
});

/** Messages of each topic as [receive time in seconds, data] */
const MESSAGES: Record<string, [number, number][]> = {
  "/a": [
    [1, 10],
    [2, 20],
    [3, 30],
  ],
  "/b": [
    [1.5, 1],
    [2.5, 2],
  ],
  "/c": [
    [0.5, 100],
    [2, 200],
  ],
};

const event = (topic: string, [sec, data]: [number, number]) => ({
  topic,
  schemaName: "",
  sizeInBytes: 0,
  receiveTime: { sec: Math.floor(sec), nsec: (sec % 1) * 1e9 },
  message: { data },
});

describe("PlotCoordinator with topics using each other's values", () => {
  it("pairs every series with the complete values of the others", async () => {
    // GIVEN three series in a cycle, each topic read in two batches with a pause between them
    const gates = new Map<string, { promise: Promise<void>; open: () => void }>();
    for (const topic of Object.keys(MESSAGES)) {
      let open = () => {};
      const promise = new Promise<void>((resolve) => {
        open = resolve;
      });
      gates.set(topic, { promise, open });
    }
    const subscribeMessageRange = vi.fn(
      ({
        topic,
        onNewRangeIterator,
      }: {
        topic: string;
        onNewRangeIterator: (iter: AsyncIterable<unknown>) => Promise<void>;
      }) => {
        const [first, ...rest] = MESSAGES[topic]!;
        void onNewRangeIterator(
          (async function* () {
            yield [event(topic, first!)];
            await gates.get(topic)!.promise;
            yield rest.map((message) => event(topic, message));
          })(),
        );
        return () => {};
      },
    );
    const renderer = new OffscreenCanvasRenderer({} as OffscreenCanvas, { name: "dark" } as Theme);
    (renderer.updateDatasets as Mock).mockResolvedValue({});
    const builder = new TimestampDatasetsBuilder();
    const coordinator = new PlotCoordinator(renderer, builder, subscribeMessageRange as never);
    const paths = ["/a.data.@sub(/b.data)", "/b.data.@sub(/c.data)", "/c.data.@sub(/a.data)"];
    coordinator.handleConfig(
      PlotBuilder.config({
        xAxisVal: "timestamp",
        paths: paths.map((value) =>
          PlotBuilder.path({ value, enabled: true, timestampMethod: "receiveTime" }),
        ),
      }),
      "dark",
      {},
    );

    // WHEN the reads start, pause, and go on one topic at a time
    const start = { sec: 0, nsec: 0 };
    coordinator.handlePlayerState(
      PlayerBuilder.playerState({
        activeData: PlayerBuilder.activeData({ startTime: start, messages: [] }),
      }),
    );
    for (const topic of ["/a", "/b", "/c"]) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      gates.get(topic)!.open();
      await vi.waitFor(() => {
        expect(coordinator["argTopicsRead"].has(topic)).toBe(true);
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 20));

    // THEN each point pairs with the value received last at or before it
    const points = (await builder.getCsvData()).map(({ data }) => data.map(({ x, y }) => [x, y]));
    expect(points).toEqual([
      [
        [2, 19],
        [3, 28],
      ],
      [
        [1.5, -99],
        [2.5, -198],
      ],
      [[2, 180]],
    ]);
    coordinator.destroy();
    builder.destroy();
  });
});
