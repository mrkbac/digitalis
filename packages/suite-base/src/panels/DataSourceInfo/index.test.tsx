/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { fromNanoSec } from "@foxglove/rostime";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ComponentProps, useState } from "react";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import { RecordingInspector } from "./index";
import { saveScan, scanCacheKey } from "./scanCache";

vi.mock("@digitalis/suite-base/components/PanelToolbar", () => ({
  __esModule: true,
  default: () => <div />,
}));
vi.mock("@digitalis/suite-base/components/MessagePipeline", async () => ({
  ...(await vi.importActual("@digitalis/suite-base/components/MessagePipeline")),
  useMessagePipeline: vi.fn(),
}));
const { useMessagePipeline: actualUseMessagePipeline } = await vi.importActual<
  typeof import("@digitalis/suite-base/components/MessagePipeline")
>("@digitalis/suite-base/components/MessagePipeline");
/** The panel with its config kept, as the Panel wrapper does */
function Inspector({
  initial = {},
}: {
  initial?: ComponentProps<typeof RecordingInspector>["config"];
}): React.JSX.Element {
  const [config, setConfig] = useState(initial);
  return (
    <RecordingInspector
      config={config}
      saveConfig={(update) => {
        setConfig((old) => ({ ...old, ...(typeof update === "function" ? update(old) : update) }));
      }}
    />
  );
}
// Scans are kept per player for the session: a fresh player per test
let players = 0;
const seek = vi.fn();
const pause = vi.fn();

async function* iterator(): AsyncIterableIterator<IteratorResult> {
  for (const sec of [0, 1, 9, 10]) {
    yield {
      type: "message-event",
      msgEvent: {
        topic: "/camera",
        receiveTime: { sec, nsec: 0 },
        message: {},
        sizeInBytes: 10,
        schemaName: "Image",
      },
    };
  }
}

const scannedIterator = vi.fn(iterator);

function setup({
  live = false,
  playerId = `player-${++players}`,
  initial,
  identity,
  endNs = 10_000_000_000n,
  panels = 1,
  files,
}: {
  live?: boolean;
  endNs?: bigint;
  panels?: number;
  playerId?: string;
  initial?: ComponentProps<typeof Inspector>["initial"];
  identity?: string;
  files?: { identity: string; topicPrefix: string; startSec: number; endSec: number }[];
} = {}) {
  vi.mocked(useMessagePipeline).mockImplementation((selector) =>
    actualUseMessagePipeline((ctx: MessagePipelineContext) =>
      selector({ ...ctx, getBatchIterator: () => scannedIterator() }),
    ),
  );
  return render(
    <MockMessagePipelineProvider
      name="example.mcap"
      startTime={fromNanoSec(0n)}
      endTime={fromNanoSec(endNs)}
      topics={[
        { name: "/camera", schemaName: "Image" },
        { name: "/imu", schemaName: "Imu" },
      ]}
      topicStats={
        new Map([
          ["/camera", { numMessages: 4 }],
          ["/imu", { numMessages: 10 }],
        ])
      }
      capabilities={live ? [] : [PLAYER_CAPABILITIES.playbackControl]}
      seekPlayback={seek}
      pausePlayback={pause}
      playerId={playerId}
      activeData={
        files
          ? {
              recordingFiles: files.map(({ startSec, endSec, ...file }) => ({
                ...file,
                start: { sec: startSec, nsec: 0 },
                end: { sec: endSec, nsec: 0 },
                library: "test",
                channels: [],
                schemaCount: 0,
                compression: [],
                attachments: [],
              })),
            }
          : identity == undefined
            ? undefined
            : {
                recordingFiles: [
                  {
                    identity,
                    library: "test",
                    channels: [],
                    schemaCount: 0,
                    compression: [],
                    attachments: [],
                  },
                ],
              }
      }
    >
      {Array.from({ length: panels }, (_, index) => (
        <Inspector key={index} initial={initial} />
      ))}
    </MockMessagePipelineProvider>,
  );
}

it("filters topics by schema and preserves summary counts", () => {
  setup();
  expect(screen.getByText("14")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search topics or schemas"), {
    target: { value: "Image" },
  });
  expect(screen.getByRole("button", { name: "/camera" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "/imu" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Scan 1 topic" })).toBeEnabled();
});

it("scans a topic and seeks to the largest interval without starting playback", async () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "/camera" }));
  fireEvent.click(screen.getByRole("button", { name: "Scan this topic" }));
  await waitFor(() => {
    expect(screen.getByText("1/2 scanned")).toBeInTheDocument();
  });
  expect(screen.getByText("≈ 40 Bytes")).toBeInTheDocument();
  expect(screen.getByText("0.40 Hz")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "8.000 s" }));
  expect(pause).toHaveBeenCalled();
  expect(seek).toHaveBeenLastCalledWith({ sec: 1, nsec: 0 });
  fireEvent.click(screen.getByRole("button", { name: "/camera: 1 messages at +0.00 s" }));
  expect(seek).toHaveBeenLastCalledWith({ sec: 0, nsec: 0 });
});

it("keeps scan results for the source when the panel is opened again", async () => {
  const { unmount } = setup({ playerId: "kept" });
  fireEvent.click(screen.getByRole("button", { name: "/camera" }));
  fireEvent.click(screen.getByRole("button", { name: "Scan this topic" }));
  await waitFor(() => {
    expect(screen.getByText("1/2 scanned")).toBeInTheDocument();
  });
  unmount();
  setup({ playerId: "kept" }).unmount();
  setup({ playerId: "kept" });
  expect(screen.getByText("1/2 scanned")).toBeInTheDocument();
  setup({ playerId: "another source" });
  expect(screen.getByText("0/2 scanned")).toBeInTheDocument();
  // The same player with a longer recording (it grew while indexing) needs a new scan
  setup({ playerId: "kept", endNs: 20_000_000_000n });
  expect(screen.getAllByText("0/2 scanned")).toHaveLength(2);
});

it("scans a compared recording again when its offset moves", async () => {
  const compared = (shiftSec: number) => [
    { identity: "file a.mcap 1 100", topicPrefix: "/a", startSec: 0, endSec: 600 },
    { identity: "file b.mcap 1 100", topicPrefix: "/b", startSec: shiftSec, endSec: shiftSec + 60 },
  ];
  const endNs = 600_000_000_000n;
  setup({ playerId: "compare", endNs, files: compared(0) }).unmount();
  const { unmount } = setup({ playerId: "compare", endNs, files: compared(0) });
  fireEvent.click(screen.getByRole("button", { name: "Scan 2 topics" }));
  await waitFor(() => {
    expect(screen.getByText("2/2 scanned")).toBeInTheDocument();
  });
  unmount();
  scannedIterator.mockClear();
  // Same player and range, B shifted by +30 s: the earlier results no longer line up
  setup({ playerId: "compare", endNs, files: compared(30) });
  expect(screen.getByText("0/2 scanned")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Scan 2 topics" }));
  await waitFor(() => {
    expect(screen.getByText("2/2 scanned")).toBeInTheDocument();
  });
  expect(scannedIterator).toHaveBeenCalled();
});

it("shows a scan in every Source info panel of the source", async () => {
  setup({ panels: 2 });
  fireEvent.click(screen.getAllByRole("button", { name: "Scan 2 topics" })[0]!);
  await waitFor(() => {
    expect(screen.getAllByText("2/2 scanned")).toHaveLength(2);
  });
});

it("opens with its saved view settings", () => {
  setup({ initial: { query: "Imu", sort: "messages", ascending: false } });
  expect(screen.getByLabelText("Search topics or schemas")).toHaveValue("Imu");
  expect(screen.queryByRole("button", { name: "/camera" })).not.toBeInTheDocument();
  expect(screen.getByRole("columnheader", { name: "Messages" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
});

it("shows the stored scan of the same recording at once, and scans it again on request", async () => {
  const identity = "file example.mcap 1 100";
  await saveScan(
    scanCacheKey([{ identity }])!,
    new Map([
      [
        "/camera",
        { count: 7, bytes: 70, estimatedBytes: false, buckets: [], largestIntervals: [] },
      ],
    ]),
  );
  setup({ identity });
  expect(await screen.findByText(/1\/2 scanned · earlier scan/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
  await waitFor(() => {
    expect(screen.getByText("2/2 scanned")).toBeInTheDocument();
  });
  expect(screen.queryByRole("button", { name: "Scan again" })).not.toBeInTheDocument();
});

it("disables recording scans for live sources", () => {
  setup({ live: true });
  expect(screen.getByRole("button", { name: "Scan 2 topics" })).toBeDisabled();
  expect(screen.getByText(/Live source: counts/)).toBeInTheDocument();
});

it("sorts message counts in both directions from the column header", () => {
  setup();
  const heading = screen.getByRole("button", { name: "Messages" });
  fireEvent.click(heading);
  const rowsDescending = screen.getAllByRole("row");
  expect(rowsDescending[1]).toHaveTextContent("/imu");
  expect(screen.getByRole("columnheader", { name: "Messages" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  fireEvent.click(heading);
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("/camera");
  expect(screen.getByRole("columnheader", { name: "Messages" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
});

it("renders metadata as labeled properties rather than raw JSON", () => {
  setup();
  fireEvent.click(screen.getByRole("tab", { name: "Metadata (1)" }));
  expect(screen.getByText("key", { selector: "dt" })).toBeInTheDocument();
  expect(screen.getByText("value", { selector: "dd" })).toBeInTheDocument();
  expect(document.querySelector("pre")).toBeNull();
});

it("keeps low-level chunk and file-offset details out of the panel", () => {
  setup();
  expect(screen.queryByRole("tab", { name: /Chunks/ })).not.toBeInTheDocument();
  expect(screen.queryByText("File offset")).not.toBeInTheDocument();
});

it("uses a shared scan, displays timing details, and reuses completed results", async () => {
  const shared = vi.fn(() => iterator());
  const decoded = vi.fn(() => iterator());
  vi.mocked(useMessagePipeline).mockImplementation((selector) =>
    actualUseMessagePipeline((ctx: MessagePipelineContext) =>
      selector({
        ...ctx,
        getBatchIterator: decoded,
        getInspectionIterator: shared,
      }),
    ),
  );
  render(
    <MockMessagePipelineProvider
      startTime={{ sec: 0, nsec: 0 }}
      endTime={{ sec: 10, nsec: 0 }}
      topics={[
        { name: "/front", schemaName: "Image", aliasedFromName: "/camera" },
        { name: "/imu", schemaName: "Imu" },
      ]}
      capabilities={[PLAYER_CAPABILITIES.playbackControl]}
      playerId={`player-${++players}`}
    >
      <Inspector />
    </MockMessagePipelineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Scan 2 topics" }));
  await waitFor(() => {
    expect(screen.getByText("2/2 scanned")).toBeInTheDocument();
  });
  expect(shared).toHaveBeenCalledTimes(1);
  expect(shared).toHaveBeenCalledWith(["/camera", "/imu"], {
    start: { sec: 0, nsec: 0 },
    end: { sec: 10, nsec: 0 },
  });
  expect(decoded).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "/front" }));
  expect(screen.getByText("Median frequency")).toBeInTheDocument();
  expect(screen.getByText("0.13–1.00 Hz")).toBeInTheDocument();
  expect(screen.getByText("Timing jitter (σ)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Scan 2 topics" }));
  expect(shared).toHaveBeenCalledTimes(1);
});

it("keeps namespace totals visible when collapsed and sorts folders by their combined counts", () => {
  vi.mocked(useMessagePipeline).mockImplementation(actualUseMessagePipeline);
  render(
    <MockMessagePipelineProvider
      startTime={{ sec: 0, nsec: 0 }}
      endTime={{ sec: 10, nsec: 0 }}
      topics={[
        { name: "/a/one", schemaName: "" },
        { name: "/a/two", schemaName: "" },
        { name: "/b/one", schemaName: "" },
      ]}
      topicStats={
        new Map([
          ["/a/one", { numMessages: 6 }],
          ["/a/two", { numMessages: 6 }],
          ["/b/one", { numMessages: 10 }],
        ])
      }
    >
      <Inspector />
    </MockMessagePipelineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tree" }));
  fireEvent.click(screen.getByRole("button", { name: "Messages" }));
  const group = screen.getByRole("button", { name: "/a 2 topics" });
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("/a");
  expect(group.closest("tr")).toHaveTextContent("12");
  expect(group.closest("tr")).toHaveTextContent("1.20 Hz");
  fireEvent.click(group);
  expect(screen.queryByRole("button", { name: "/a/one" })).not.toBeInTheDocument();
  expect(group.closest("tr")).toHaveTextContent("12");
});
