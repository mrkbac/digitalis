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

/** The Navigation API's entry index and URLs, which jsdom lacks, following jsdom's history. */
function mockNavigation(): void {
  const urls = [window.location.href];
  const entry = { index: 0 };
  const { history } = window;
  const pushState = history.pushState.bind(history);
  const replaceState = history.replaceState.bind(history);
  const go = history.go.bind(history);
  vi.spyOn(history, "pushState").mockImplementation((state, unused, url) => {
    pushState(state, unused, url);
    urls.splice(++entry.index, urls.length, window.location.href);
  });
  vi.spyOn(history, "replaceState").mockImplementation((state, unused, url) => {
    replaceState(state, unused, url);
    urls[entry.index] = window.location.href;
  });
  // Like the browser, moves only once the traversal is done, just before its popstate event
  const deltas: number[] = [];
  const onTraversed = () => {
    entry.index = Math.min(Math.max(entry.index + deltas.shift()!, 0), urls.length - 1);
  };
  window.addEventListener("popstate", onTraversed);
  onTestFinished(() => {
    window.removeEventListener("popstate", onTraversed);
  });
  vi.spyOn(history, "go").mockImplementation((delta = 0) => {
    deltas.push(delta);
    go(delta);
  });
  vi.spyOn(history, "back").mockImplementation(() => {
    history.go(-1);
  });
  vi.spyOn(history, "forward").mockImplementation(() => {
    history.go(1);
  });
  vi.stubGlobal("navigation", {
    currentEntry: entry,
    entries: () => urls.map((url) => ({ url })),
  });
}

describe("useBackCloses", () => {
  beforeEach(() => {
    mockNavigation();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  it("closes no page on Forward to the entry of a page closed another way", async () => {
    mockViewport(375, 812, "coarse");
    const parent = renderPage();
    const child = renderPage();
    child.close();
    await settle();
    act(() => {
      window.history.forward();
    });
    await settle();
    expect(parent.onClose).not.toHaveBeenCalled();
    // Back from the parent still closes it
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(parent.onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps the newest URL on a Back over several pages at once", async () => {
    mockViewport(375, 812, "coarse");
    const parent = renderPage();
    window.history.replaceState(undefined, "", "?time=10");
    const child = renderPage();
    window.history.replaceState(undefined, "", "?time=20");
    act(() => {
      window.history.go(-2);
    });
    await waitFor(() => {
      expect(parent.onClose).toHaveBeenCalledTimes(1);
    });
    expect(child.onClose).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?time=20");
  });

  it("keeps the URL a page writes as Back closes it", async () => {
    mockViewport(375, 812, "coarse");
    const page = renderPage();
    window.history.replaceState(undefined, "", "?ds=remote-file&time=10");
    page.onClose.mockImplementation(() => {
      window.history.replaceState(undefined, "", "/");
    });
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(page.onClose).toHaveBeenCalledTimes(1);
    });
    expect(window.location.search).toBe("");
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

  it("keeps a URL the app writes while the entry is being removed", async () => {
    mockViewport(375, 812, "coarse");
    const page = renderPage();
    page.close();
    // A recording opened from the catalog closes the catalog and then writes its source
    await Promise.resolve();
    window.history.replaceState(undefined, "", "?ds=remote-file");
    await settle();
    expect(window.location.search).toBe("?ds=remote-file");
  });

  it("closes only the topmost page after one page opened as another closed", async () => {
    mockViewport(375, 812, "coarse");
    // The Open screen closes as the workspace shows: the workspace pushes its entry before the
    // Open screen's entry is removed
    const openScreen = renderPage();
    openScreen.close();
    const workspace = renderPage();
    await settle();
    const menu = renderPage();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(menu.onClose).toHaveBeenCalledTimes(1);
    });
    expect(workspace.onClose).not.toHaveBeenCalled();
    menu.close();
    await settle();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(workspace.onClose).toHaveBeenCalledTimes(1);
    });
    expect(openScreen.onClose).not.toHaveBeenCalled();
  });

  it("adds no history entry in a wide window", () => {
    mockViewport(1280, 800, "fine");
    const length = window.history.length;
    renderPage();
    expect(window.history.length).toBe(length);
  });
});
