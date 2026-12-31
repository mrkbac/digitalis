/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import clipboard from "@digitalis/suite-base/util/clipboard";

import CopyButton from "./CopyButton";

describe("CopyButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(clipboard, "copy").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function renderCopied() {
    const view = render(<CopyButton getText={() => "text"}>Copy</CopyButton>);
    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    return view;
  }

  it("shows that it copied for a moment", async () => {
    const { container } = await renderCopied();
    const copiedIcon = container.querySelector("svg")!.outerHTML;
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(container.querySelector("svg")!.outerHTML).not.toBe(copiedIcon);
  });

  it("leaves no timer behind when it is removed", async () => {
    const { unmount } = await renderCopied();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
