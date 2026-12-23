/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { fromNanoSec } from "@foxglove/rostime";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ComponentProps, useState } from "react";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { RecordingInspector } from "./index";
import { saveScan, scanCacheKey } from "./scanCache";

vi.mock("@digitalis/suite-base/components/PanelToolbar", () => ({
  __esModule: true,
  default: () => <div />,
}));
// The topic menu needs the layout; the test checks only which topic it opens for
vi.mock("@digitalis/suite-base/components/TopicList/ContextMenu", () => ({
  ContextMenu: ({ messagePaths }: { messagePaths: { path: string }[] }) => (
    <div role="menu" aria-label={`Menu for ${messagePaths.map(({ path }) => path).join(", ")}`} />
  ),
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
let timeFormat = "TOD";
function AppConfig({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <AppConfigurationContext.Provider
      value={makeMockAppConfiguration([[AppSetting.TIME_FORMAT, timeFormat]])}
    >
      {children}
    </AppConfigurationContext.Provider>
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
  startNs = 0n,
  endNs = 10_000_000_000n,
  panels = 1,
  name = "example.mcap",
  files,
  urls,
}: {
  live?: boolean;
  startNs?: bigint;
  endNs?: bigint;
  panels?: number;
  name?: string;
  playerId?: string;
  initial?: ComponentProps<typeof Inspector>["initial"];
  identity?: string;
  urls?: string[];
  files?: { identity: string; topicPrefix: string; startSec: number; endSec: number }[];
} = {}) {
  vi.mocked(useMessagePipeline).mockImplementation((selector) =>
    actualUseMessagePipeline((ctx: MessagePipelineContext) =>
      selector({ ...ctx, getBatchIterator: () => scannedIterator() }),
    ),
  );
  return render(
    <MockMessagePipelineProvider
      name={name}
      urlState={urls && { sourceId: "remote-file", parameters: { urls } }}
      startTime={fromNanoSec(startNs)}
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
    { wrapper: AppConfig },
  );
}

it("filters topics by schema and preserves summary counts", () => {
  setup();
  expect(screen.getByText("14")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Filter topics or schemas"), {
    target: { value: "Image" },
  });
  expect(screen.getByRole("button", { name: "/camera" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "/imu" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Scan 1 topic" })).toBeEnabled();
});

it("opens a topic's context menu from its button, which touch reaches", () => {
  // Given the topic table
  setup();

  // When a topic's Open in panel button is clicked
  const row = screen.getByRole("button", { name: "/imu" }).closest("tr")!;
  fireEvent.click(within(row).getByRole("button", { name: "Open in panel" }));

  // Then the topic's menu opens, as on a right-click
  expect(screen.getByRole("menu", { name: "Menu for /imu" })).toBeInTheDocument();
});

describe("summary copy", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });
  afterEach(() => {
    if (original) {
      Object.defineProperty(navigator, "clipboard", original);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  const copiedSummary = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy summary" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    return String(writeText.mock.calls.at(-1)?.[0]);
  };

  it("copies single values raw and the whole summary as lines", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Copy duration" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith("10.000000000");
    });
    const summary = await copiedSummary();
    expect(summary).toContain("Duration: 0:00:10.000");
    expect(summary).toContain("Messages: 14 · 1.4/s");
  });

  it("leaves the query string out of the source", async () => {
    setup({ name: "https://example.com/data/example.mcap?token=secret" });
    const summary = await copiedSummary();
    expect(summary).toContain("Source: https://example.com/data/example.mcap\n");
    expect(summary).not.toContain("secret");
  });

  it("keeps every remote recording without its query, even one holding a URL", async () => {
    const urls = [
      "https://example.com/a.mcap?redirect=x,https://example.com/path&token=secret",
      "https://example.com/b.mcap?sig=two",
    ];
    setup({ name: urls.join(), urls });
    const summary = await copiedSummary();
    expect(summary).toContain("Source: https://example.com/a.mcap · https://example.com/b.mcap\n");
    expect(summary).not.toMatch(/secret|sig=/);
  });

  it("leaves login details and the fragment out of URLs and plain names", async () => {
    setup({ name: "https://user:pass@example.com/a.mcap?sig=one#frag\nsession:one.mcap?x#frag" });
    const summary = await copiedSummary();
    expect(summary).toContain("Source: https://example.com/a.mcap · session:one.mcap\n");
    expect(summary).not.toMatch(/user|pass|sig|frag/);
  });

  it("shows recording times as raw seconds alone in seconds mode", async () => {
    timeFormat = "SEC";
    const startNs = 1_700_000_000_000_000_000n;
    setup({ startNs, endNs: startNs + 10_000_000_000n });
    const summary = await copiedSummary();
    timeFormat = "TOD";
    expect(summary).toMatch(/^Start: 1700000000\.000000000\b/m);
    expect(summary).toContain("End: 1700000010.000000000\n");
  });

  it("labels live counts as observed and leaves out the end", async () => {
    setup({ live: true });
    const summary = await copiedSummary();
    expect(summary).toContain("Observed: 14");
    expect(summary).not.toContain("End:");
  });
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
  expect(screen.getByLabelText("Filter topics or schemas")).toHaveValue("Imu");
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
    { wrapper: AppConfig },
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
    { wrapper: AppConfig },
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
