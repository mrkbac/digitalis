/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";

/** Evaluates the max-width, max-height and pointer features the hook's query uses. */
function mockViewport(width: number, height: number, pointer: "fine" | "coarse"): void {
  const matches = (query: string) =>
    query
      .replace(/^@media\s*/, "")
      .split(",")
      .some((part) =>
        [...part.matchAll(/\(([\w-]+):\s*([\w.]+)\)/g)].every(([, feature, value]) => {
          switch (feature) {
            case "max-width":
              return width <= parseFloat(value!);
            case "max-height":
              return height <= parseFloat(value!);
            case "pointer":
              return pointer === value;
            default:
              throw new Error(`unexpected media feature ${feature}`);
          }
        }),
      );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("useNarrowWindow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["phone, portrait", 375, 812, "coarse", true],
    ["phone, landscape", 812, 375, "coarse", true],
    ["desktop window made narrow", 500, 900, "fine", true],
    ["short desktop window (devtools docked)", 1440, 480, "fine", false],
    ["tablet", 1024, 768, "coarse", false],
    ["desktop", 1280, 800, "fine", false],
  ] as const)("%s", (_name, width, height, pointer, narrow) => {
    mockViewport(width, height, pointer);
    expect(renderHook(() => useNarrowWindow()).result.current).toBe(narrow);
  });
});

describe("useBackCloses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A page that is open until `close` or its own onClose, as a dialog's state would be. */
  function renderPage() {
    const onClose = vi.fn();
    const page = renderHook(
      ({ open }: { open: boolean }) => {
        useBackCloses({ open, onClose });
      },
      { initialProps: { open: true } },
    );
    return {
      onClose,
      close: () => {
        page.rerender({ open: false });
      },
    };
  }

  /** Waits for the history traversal that removes closed pages' entries. */
  async function settle(): Promise<void> {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it("closes the page on Back", async () => {
    mockViewport(375, 812, "coarse");
    const page = renderPage();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(page.onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("closes only the topmost of nested pages", async () => {
    mockViewport(375, 812, "coarse");
    const parent = renderPage();
    const child = renderPage();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(child.onClose).toHaveBeenCalledTimes(1);
    });
    expect(parent.onClose).not.toHaveBeenCalled();
    child.close();
    await settle();
    parent.close();
    await settle();
  });

  it("removes its entry when closed another way, keeping the URL the app wrote meanwhile", async () => {
    mockViewport(375, 812, "coarse");
    const lengths: number[] = [];
    for (let i = 0; i < 5; i++) {
      const page = renderPage();
      lengths.push(window.history.length);
      window.history.replaceState(undefined, "", `?time=${i}`);
      page.close();
      await settle();
      expect(page.onClose).not.toHaveBeenCalled();
    }
    // Each page reuses the entry the last one left: nothing piles up to go Back through
    expect(new Set(lengths).size).toBe(1);
    expect(window.location.search).toBe("?time=4");
  });

  it("adds no history entry in a wide window", () => {
    mockViewport(1280, 800, "fine");
    const length = window.history.length;
    renderPage();
    expect(window.history.length).toBe(length);
  });
});
