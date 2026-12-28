/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mock } from "vitest";

import { pushAll } from "@digitalis/den/collection";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import PanelSetup, { Fixture } from "@digitalis/suite-base/stories/PanelSetup";

import Watch from ".";
import { DEFAULT_CONFIG, WatchConfig } from "./config";

const datatypes: Fixture["datatypes"] = new Map([
  [
    "example/State",
    {
      definitions: [
        { name: "IDLE", type: "uint8", isConstant: true, value: 0 },
        { name: "MOVING", type: "uint8", isConstant: true, value: 1 },
        { name: "mode", type: "uint8" },
        { name: "speed", type: "float64" },
        { name: "label", type: "string" },
        { name: "ok", type: "bool" },
        { name: "ranges", type: "float32", isArray: true },
        { name: "pose", type: "example/Pose" },
      ],
    },
  ],
  [
    "example/Pose",
    {
      definitions: [
        { name: "x", type: "float64" },
        { name: "y", type: "float64" },
      ],
    },
  ],
]);

const fixture: Fixture = {
  datatypes,
  topics: [{ name: "/state", schemaName: "example/State" }],
  frame: {
    "/state": [
      {
        topic: "/state",
        receiveTime: { sec: 10, nsec: 0 },
        schemaName: "example/State",
        sizeInBytes: 0,
        message: {
          mode: 1,
          speed: 12.3456789,
          label: "forward",
          ok: true,
          ranges: [1.5, 2.25, 3, 4, 5, 6],
          pose: { x: 1, y: 2 },
        },
      },
    ],
  },
};

const config: WatchConfig = {
  ...DEFAULT_CONFIG,
  sparklines: true,
  rows: [
    { id: "a", path: "/state.speed", label: "Speed", precision: 2, unit: "m/s" },
    { id: "b", path: "/state.speed.@mul(3.6)", label: "Speed", precision: 1, unit: "km/h" },
    { id: "c", path: "/state.mode" },
    { id: "d", path: "/state.label" },
    { id: "e", path: "/state.ok" },
    { id: "f", path: "/state.ranges" },
    { id: "g", path: "/state.pose" },
    { id: "h", path: "/state.." },
  ],
};

function renderWatch(overrideConfig?: WatchConfig, activeData?: Fixture["activeData"]) {
  return render(
    <PanelSetup fixture={{ ...fixture, activeData }}>
      <Watch overrideConfig={overrideConfig} />
    </PanelSetup>,
  );
}

/** The panel after one message; rerender with the next `sec` to send another. */
function watchAt(
  sec: number,
  message: { speed: number; label: string },
  rows: WatchConfig["rows"],
): React.JSX.Element {
  const event: MessageEvent = {
    topic: "/state",
    receiveTime: { sec, nsec: 0 },
    schemaName: "example/State",
    sizeInBytes: 0,
    message,
  };
  return (
    <PanelSetup
      fixture={{
        datatypes,
        topics: [{ name: "/state", schemaName: "example/State" }],
        frame: { "/state": [event] },
      }}
    >
      <Watch overrideConfig={{ ...DEFAULT_CONFIG, sparklines: true, flashChanges: true, rows }} />
    </PanelSetup>
  );
}

describe("Watch", () => {
  it("shows the latest value of each row", async () => {
    renderWatch(config);
    await waitFor(() => {
      expect(screen.getByText("12.35")).toBeInTheDocument();
    });
    const values = screen
      .getAllByTestId("watch-row")
      .map((row) => row.querySelector("[data-value]")?.textContent);
    expect(values).toEqual([
      "12.35",
      "44.4",
      "MOVING (1)",
      '"forward"',
      "true",
      "(6) [1.5, 2.25, 3, 4, …]",
      "{x, y}",
      "—",
    ]);
    const names = screen
      .getAllByTestId("watch-row")
      .map((row) => row.querySelector("[role=button]")?.textContent);
    expect(names.slice(0, 3)).toEqual(["Speed", "Speed", "/state.mode"]);
    expect(screen.getByText("km/h")).toBeInTheDocument();
    // The invalid path is logged by the parser
    (console.error as Mock).mockClear();
  });

  it("sizes and repaints a row's sparkline when its canvas is resized", async () => {
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        public constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        public observe() {}
        public disconnect() {}
      },
    );
    try {
      renderWatch(config);
      await waitFor(() => {
        expect(screen.getByText("12.35")).toBeInTheDocument();
      });
      const value = screen.getAllByTestId("watch-row")[0]!.querySelector("[data-value]")!;
      value.textContent = "stale";
      act(() => {
        for (const callback of callbacks) {
          callback(
            [{ contentRect: { width: 60, height: 16 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
        }
      });
      expect(value.textContent).toBe("12.35");
      const canvas = screen.getAllByTestId("watch-row")[0]!.querySelector("canvas")!;
      expect(canvas.width).toBe(Math.round(60 * window.devicePixelRatio));
      expect(canvas.height).toBe(Math.round(16 * window.devicePixelRatio));
      (console.error as Mock).mockClear();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("restarts one opacity-only flash per row instead of piling them up", async () => {
    const animation = { currentTime: 300, play: vi.fn() };
    const animate = vi.fn(() => animation);
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    try {
      const rows = [
        { id: "a", path: "/state.speed" },
        { id: "b", path: "/state.label" },
      ];
      const { rerender } = render(watchAt(1, { speed: 1, label: "same" }, rows));
      await screen.findByText("1");
      expect(animate).not.toHaveBeenCalled(); // the first value is not a change

      rerender(watchAt(2, { speed: 2, label: "same" }, rows));
      await screen.findByText("2");
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.contexts[0]).toBe(
        screen.getAllByTestId("watch-row")[0]!.querySelector("[data-flash]"),
      );
      const [keyframes] = animate.mock.calls[0] as unknown as [Keyframe[]];
      expect(keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);

      rerender(watchAt(3, { speed: 3, label: "same" }, rows));
      await screen.findByText("3");
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animation.currentTime).toBe(0);
      expect(animation.play).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });

  it("only touches the sparkline canvas of rows with a trend", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        #callback: ResizeObserverCallback;
        public constructor(callback: ResizeObserverCallback) {
          this.#callback = callback;
        }
        public observe() {
          this.#callback(
            [{ contentRect: { width: 60, height: 16 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        public disconnect() {}
      },
    );
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    try {
      const rows = [
        { id: "a", path: "/state.speed" },
        { id: "b", path: "/state.label" },
      ];
      const { rerender } = render(watchAt(1, { speed: 1, label: "one" }, rows));
      await screen.findByText('"one"');
      rerender(watchAt(2, { speed: 2, label: "two" }, rows));
      await screen.findByText('"two"');
      const [speedCanvas, labelCanvas] = screen
        .getAllByTestId("watch-row")
        .map((row) => row.querySelector("canvas"));
      expect(getContext.mock.contexts).toContain(speedCanvas);
      expect(getContext.mock.contexts).not.toContain(labelCanvas);
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("leaves the DOM alone for what a new message does not change", async () => {
    const rows: WatchConfig["rows"] = [
      { id: "a", path: "/state.label" },
      { id: "b", path: "/state.speed" },
    ];
    const { rerender } = render(watchAt(1, { speed: 1, label: "same" }, rows));
    await screen.findByText('"same"');
    const [same, changing] = screen.getAllByTestId("watch-row");
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => {
      pushAll(changes, records);
    });
    observer.observe(same!, { subtree: true, attributes: true, childList: true });
    const valueText = changing!.querySelector("[data-value]")!.firstChild;

    rerender(watchAt(2, { speed: 2, label: "same" }, rows));
    await waitFor(() => {
      expect(changing!.querySelector("[data-value]")).toHaveTextContent("2");
    });

    pushAll(changes, observer.takeRecords());
    observer.disconnect();
    expect(changes).toEqual([]);
    // The text is changed in place, not replaced
    expect(changing!.querySelector("[data-value]")!.firstChild).toBe(valueText);
  });

  it("marks stale values even with the age column hidden", async () => {
    // Paused 30 s after the only message
    renderWatch(
      { ...config, showAge: false },
      { currentTime: { sec: 40, nsec: 0 }, isPlaying: false },
    );
    await waitFor(() => {
      expect(screen.getAllByTestId("watch-row")[0]).toHaveAttribute("data-stale", "true");
    });
    expect(document.querySelector("[data-age]")).toBeNull();
    // The invalid path is logged by the parser
    (console.error as Mock).mockClear();
  });

  it("explains how to add rows when empty", () => {
    renderWatch();
    expect(screen.getByText(/Add a message path below/)).toBeInTheDocument();
  });

  it("adds a typed path on Enter; an Enter that picked a suggestion only fills the input", async () => {
    const user = userEvent.setup();
    renderWatch();
    const input = screen.getByPlaceholderText("Add message path…");
    await user.click(input);
    await user.type(input, "/state.speed");
    // What the path input does when Enter picks a suggestion: handle the key, then blur
    const pick = (event: KeyboardEvent) => {
      event.preventDefault();
      input.blur();
    };
    input.addEventListener("keydown", pick, { once: true });
    await user.keyboard("{Enter}");
    expect(input).toHaveFocus();
    expect(screen.queryAllByTestId("watch-row")).toHaveLength(0);

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getAllByTestId("watch-row")).toHaveLength(1);
    });
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("shows an expanded message as a tree whose fields can become rows", async () => {
    // The add buttons are revealed on hover, which jsdom doesn't apply
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderWatch();
    const input = screen.getByPlaceholderText("Add message path…");
    await user.type(input, "/state.pose{Enter}/state.ok{Enter}");
    await waitFor(() => {
      expect(screen.getByText("{x, y}")).toBeInTheDocument();
    });
    await user.click(within(screen.getAllByTestId("watch-row")[0]!).getByLabelText("Expand"));
    const tree = await screen.findByTestId("watch-tree");
    expect(tree).toHaveTextContent("x1y2");
    await user.click(within(tree).getAllByLabelText(/Add as row/)[1]!);
    // Inserted right below the row it came from
    await waitFor(() => {
      expect(
        screen
          .getAllByTestId("watch-row")
          .map((row) => row.querySelector("[role=button]")?.textContent),
      ).toEqual(["/state.pose", "/state.pose.y", "/state.ok"]);
    });
  });
});
