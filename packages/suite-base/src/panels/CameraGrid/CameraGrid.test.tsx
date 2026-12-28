/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import type { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { CameraGrid, Tile } from "./CameraGrid";
import { GridRenderer } from "./GridRenderer";
import { DEFAULT_CONFIG, makeTile } from "./types";

describe("CameraGrid tile", () => {
  it("is focusable and maximizes, zooms and pans from the keyboard", () => {
    const renderer = {
      attach: vi.fn(),
      detach: vi.fn(),
      setTileConfig: vi.fn(),
      zoomAt: vi.fn(),
      panBy: vi.fn(),
      resetView: vi.fn(() => false),
      hasModifiedView: vi.fn(() => false),
    };
    const onToggleMaximize = vi.fn();
    render(
      <ThemeProvider isDark>
        <Tile
          tile={makeTile("/camera")}
          renderer={renderer as unknown as GridRenderer}
          showLabels
          showTimestamps={false}
          showTimeDifferences={false}
          maximized={false}
          onToggleMaximize={onToggleMaximize}
          onPress={vi.fn()}
        />
      </ThemeProvider>,
    );
    const tile = screen.getByRole("button", { name: "/camera" });
    expect(tile.tabIndex).toBe(0);

    fireEvent.keyDown(tile, { key: "Enter" });
    expect(onToggleMaximize).toHaveBeenCalledWith("/camera");

    // Default view: arrows and minus are playback shortcuts, so they bubble on
    expect(fireEvent.keyDown(tile, { key: "ArrowRight" })).toBe(true);
    expect(fireEvent.keyDown(tile, { key: "-" })).toBe(true);
    expect(renderer.panBy).not.toHaveBeenCalled();

    fireEvent.keyDown(tile, { key: "+" });
    renderer.hasModifiedView.mockReturnValue(true);
    fireEvent.keyDown(tile, { key: "-" });
    expect(renderer.zoomAt.mock.calls.map(([, factor]) => factor)).toEqual([1.25, 0.8]);

    expect(fireEvent.keyDown(tile, { key: "ArrowRight" })).toBe(false);
    expect(renderer.panBy).toHaveBeenCalledWith("/camera", -40, -0);
    // Shift/Alt+arrows step playback even while zoomed
    expect(fireEvent.keyDown(tile, { key: "ArrowRight", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(tile, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(renderer.panBy).toHaveBeenCalledTimes(1);

    // Unbound keys (e.g. Escape for the panel) bubble on
    const escape = fireEvent.keyDown(tile, { key: "Escape" });
    expect(escape).toBe(true);
  });

  function renderTile() {
    const renderer = {
      attach: vi.fn(),
      detach: vi.fn(),
      setTileConfig: vi.fn(),
      zoomAt: vi.fn(),
      panBy: vi.fn(),
      resetView: vi.fn(() => false),
      hasModifiedView: vi.fn(() => false),
    };
    render(
      <ThemeProvider isDark>
        <Tile
          tile={makeTile("/camera")}
          renderer={renderer as unknown as GridRenderer}
          showLabels
          showTimestamps={false}
          showTimeDifferences={false}
          maximized={false}
          onToggleMaximize={vi.fn()}
          onPress={vi.fn()}
        />
      </ThemeProvider>,
    );
    return { renderer, tile: screen.getByRole("button", { name: "/camera" }) };
  }

  it("keeps the view on a click with jitter and pans once the pointer really moves", () => {
    const { renderer, tile } = renderTile();
    tile.setPointerCapture = vi.fn();

    fireEvent.pointerDown(tile, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(tile, { clientX: 11, clientY: 11 });
    fireEvent.pointerUp(tile);
    expect(renderer.panBy).not.toHaveBeenCalled();

    fireEvent.pointerDown(tile, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(tile, { clientX: 15, clientY: 10 });
    fireEvent.pointerMove(tile, { clientX: 16, clientY: 10 });
    expect(renderer.panBy.mock.calls).toEqual([
      ["/camera", 5, 0],
      ["/camera", 1, 0],
    ]);
  });

  it("pans on a trackpad swipe and zooms on a mouse wheel or pinch, like the Image panel", () => {
    const { renderer, tile } = renderTile();

    fireEvent.wheel(tile, { deltaY: 10 });
    fireEvent.wheel(tile, { deltaY: -5, ctrlKey: true });
    expect(renderer.zoomAt.mock.calls.map(([, ratio]) => ratio)).toEqual([0.9, 1.05]);

    fireEvent.wheel(tile, { deltaX: 4, deltaY: 2 });
    expect(renderer.panBy).toHaveBeenCalledWith("/camera", -4, -2);
    expect(renderer.zoomAt).toHaveBeenCalledTimes(2);
  });
});

it("compares the cameras' times to the one pressed last, but not while one is shown alone", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
  const setTimeReference = vi.spyOn(GridRenderer.prototype, "setTimeReference");
  onTestFinished(() => {
    vi.unstubAllGlobals();
    setTimeReference.mockRestore();
  });
  const context: Partial<BuiltinPanelExtensionContext> = {
    initialState: {
      ...DEFAULT_CONFIG,
      tiles: [makeTile("/front"), makeTile("/left")],
      showTimeDifferences: true,
    },
    panelElement: document.createElement("div"),
    watch: vi.fn(),
    subscribe: vi.fn(),
    saveState: vi.fn(),
    unstable_setMessagePathDropConfig: vi.fn(),
    updatePanelSettingsEditor: vi.fn(),
  };
  render(
    <ThemeProvider isDark>
      <CameraGrid context={context as BuiltinPanelExtensionContext} />
    </ThemeProvider>,
  );
  expect(setTimeReference).toHaveBeenLastCalledWith("/front");

  const left = screen.getByRole("button", { name: "/left" });
  fireEvent.focus(left);
  expect(setTimeReference).toHaveBeenLastCalledWith("/left");

  fireEvent.doubleClick(left);
  expect(setTimeReference).toHaveBeenLastCalledWith(undefined);
  fireEvent.doubleClick(screen.getByRole("button", { name: "/left" }));
  expect(setTimeReference).toHaveBeenLastCalledWith("/left");
});
