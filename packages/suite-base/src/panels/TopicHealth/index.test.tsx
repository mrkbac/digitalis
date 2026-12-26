/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { composeStories } from "storybook-react-rsbuild";

import * as stories from "./index.stories";

// jsdom has no layout, so render every row
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({
    count,
    getItemKey,
  }: {
    count: number;
    getItemKey: (i: number) => string;
  }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: getItemKey(index),
        start: 0,
        end: 0,
      })),
    getTotalSize: () => 0,
    measureElement: () => {},
  }),
}));

const { Recording, CountsOnly } = composeStories(stories);

/** The topic's name in the table, which opens it in Raw Messages. */
const topicButton = (topic: string) =>
  screen
    .queryAllByTitle(`Open ${topic} in Raw Messages`)
    .find((element) => element.textContent !== "");

describe("TopicHealth", () => {
  it("summarizes recording health and filters by status", async () => {
    render(<Recording />);
    // /gps ended 5 s before the playback time; /lidar/rear/points runs at 6 Hz against 10 Hz.
    const stale = await screen.findByRole("button", { name: "1 Stale" });
    expect(screen.getByRole("button", { name: "1 Slow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "6 OK" })).toBeInTheDocument();

    fireEvent.click(stale);
    expect(topicButton("/gps")).toHaveTextContent(/^\/gps$/);
    expect(topicButton("/imu")).toBeUndefined();
  });

  it("marks each topic row for the menu that copies its name", async () => {
    render(<Recording />);
    await screen.findByRole("button", { name: "1 Stale" });
    const button = topicButton("/gps")!;
    expect(button.closest("tr")).toHaveAttribute("data-copy-name", "/gps");
    expect(button).toHaveAttribute("data-context-press");
  });

  it("does not render again while a recording is paused", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const onRender = vi.fn();
      render(
        <Profiler id="panel" onRender={onRender}>
          <Recording />
        </Profiler>,
      );
      await screen.findByRole("button", { name: "1 Stale" });
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      onRender.mockClear();
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(onRender).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("searches topics and schemas", async () => {
    render(<Recording />);
    fireEvent.change(await screen.findByLabelText("Filter topics"), {
      target: { value: "pointcloud" },
    });
    expect(topicButton("/lidar/front/points")).toBeInTheDocument();
    expect(topicButton("/imu")).toBeUndefined();
  });

  it("colors each part of a topic", async () => {
    render(<Recording />);
    await screen.findByRole("button", { name: "1 Slow" });
    const colored =
      topicButton("/lidar/front/points")!.querySelectorAll<HTMLElement>("span[style*=color]");
    expect([...colored].map((el) => el.textContent)).toEqual(["lidar", "front", "points"]);
  });

  it("measures sources that only report message counts", async () => {
    render(<CountsOnly />);
    // 121 messages over 20 s is about 6 Hz, below the configured 10 Hz.
    expect(await screen.findByRole("button", { name: "1 Slow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7 OK" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Not measured/ })).not.toBeInTheDocument();
  });
});
