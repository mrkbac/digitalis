/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";

import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import { PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import { START_SCREEN_ID } from "@digitalis/suite-base/util/startScreen";

import { lazyPanel, preloadPanel } from "./lazyPanel";

type PanelModule = Awaited<ReturnType<PanelInfo["module"]>>;

const panelModule = (text: string) => ({ default: () => <p>{text}</p> }) as unknown as PanelModule;

function heldModule(text: string) {
  let release = () => {};
  const held = new Promise<PanelModule>((resolve) => {
    release = () => {
      resolve(panelModule(text));
    };
  });
  return {
    module: async () => await held,
    release: async () => {
      await act(async () => {
        release();
      });
    },
  };
}

describe("lazyPanel", () => {
  beforeEach(() => {
    const startScreen = document.createElement("div");
    startScreen.id = START_SCREEN_ID;
    document.body.append(startScreen);
  });
  afterEach(() => {
    document.getElementById(START_SCREEN_ID)?.remove();
  });

  it("removes the start screen once all panels are there", async () => {
    const first = heldModule("first");
    const second = heldModule("second");
    const First = lazyPanel(first.module);
    const Second = lazyPanel(second.module);
    render(
      <>
        <First childId="a" />
        <Second childId="b" />
      </>,
    );

    await first.release();
    expect(screen.queryByText("first")).not.toBeNull();
    expect(document.getElementById(START_SCREEN_ID)).not.toBeNull();

    await second.release();
    expect(screen.queryByText("second")).not.toBeNull();
    expect(document.getElementById(START_SCREEN_ID)).toBeNull();
  });

  it("shows a preloaded panel in its first render", async () => {
    const module = vi.fn(async () => panelModule("preloaded"));
    preloadPanel(module);
    await act(async () => {});

    const Component = lazyPanel(module);
    render(<Component childId="a" />);
    expect(screen.queryByText("preloaded")).not.toBeNull();
    expect(module).toHaveBeenCalledTimes(1);
  });

  it("reports a module that fails to load, and tries again when shown again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const module = vi
      .fn<PanelInfo["module"]>()
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValueOnce(panelModule("back"));
    const Component = lazyPanel(module);
    const { unmount } = render(
      <ErrorBoundary>
        <Component childId="a" />
      </ErrorBoundary>,
    );
    await act(async () => {});
    expect(screen.queryByText("back")).toBeNull();
    unmount();

    render(<Component childId="a" />);
    await act(async () => {});
    expect(screen.queryByText("back")).not.toBeNull();
    vi.mocked(console.error).mockClear();
  });
});
