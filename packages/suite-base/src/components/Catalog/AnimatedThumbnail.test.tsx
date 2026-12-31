// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { act, render, waitFor } from "@testing-library/react";

import { AnimatedThumbnail } from "./AnimatedThumbnail";
import { CatalogRecording } from "./types";

function recordingWith(url: string): CatalogRecording {
  return {
    id: "run",
    name: "run",
    source: { type: "remote-file", url: "https://example.com/run.mcap" },
    previewTopics: ["/CAM_FRONT"],
    previews: { "/CAM_FRONT": vi.fn(() => [{ offsetSec: 0, url }]) },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("loads the clip again only when the recording was updated", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      public constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
      public observe() {
        this.callback([{ isIntersecting: true }]);
      }
      public disconnect() {}
    },
  );
  const first = recordingWith("https://example.com/first.jpg");
  const { container, rerender } = render(<AnimatedThumbnail recording={first} />);
  const shown = () => container.querySelector("img")?.getAttribute("src");
  await waitFor(() => {
    expect(shown()).toBe("https://example.com/first.jpg");
  });

  rerender(<AnimatedThumbnail recording={first} className="other" />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(first.previews!["/CAM_FRONT"]).toHaveBeenCalledTimes(1);

  rerender(<AnimatedThumbnail recording={recordingWith("https://example.com/second.jpg")} />);
  await waitFor(() => {
    expect(shown()).toBe("https://example.com/second.jpg");
  });
});
