/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, render, screen } from "@testing-library/react";
import { composeStories } from "storybook-react-rsbuild";

import * as stories from "./index.stories";

const { SimpleExample } = composeStories(stories);

describe("PlaybackPerformance", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps updating while it is shown", async () => {
    render(<SimpleExample />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText(/\d fps$/)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(screen.getByText(/\d fps$/)).toBeInTheDocument();

    // The test setup's ResizeObserver calls back synchronously, inside a render.
    const errors = vi.mocked(console.error).mock.calls.map(([message]) => String(message));
    vi.mocked(console.error).mockClear();
    expect(errors.filter((message) => !message.includes("flushSync"))).toEqual([]);
  });
});
