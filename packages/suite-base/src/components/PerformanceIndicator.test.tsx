/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import PanelCatalogContext, {
  type PanelCatalog,
} from "@digitalis/suite-base/context/PanelCatalogContext";
import { initI18n } from "@digitalis/suite-base/i18n";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import {
  addDrawStatsSource,
  type DrawStatsSource,
} from "@digitalis/suite-base/util/panelDrawStats";

import { PerformanceIndicator } from "./PerformanceIndicator";

const catalog = {
  getPanels: () => [],
  getPanelByType: () => ({ title: "3D" }),
} as unknown as PanelCatalog;

function renderIndicator() {
  render(
    <ThemeProvider isDark>
      <MockMessagePipelineProvider>
        <MockCurrentLayoutProvider>
          <PanelCatalogContext.Provider value={catalog}>
            <PanelStateContextProvider>
              <PerformanceIndicator />
            </PanelStateContextProvider>
          </PanelCatalogContext.Provider>
        </MockCurrentLayoutProvider>
      </MockMessagePipelineProvider>
    </ThemeProvider>,
  );
}

const card = () => screen.queryByTestId("performance-card");

describe("PerformanceIndicator", () => {
  beforeAll(async () => {
    await initI18n();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the drawing of each panel after a click, and measures it only then", () => {
    vi.useFakeTimers();
    const panel = document.createElement("div");
    panel.dataset.panelId = "3D!a";
    const source: DrawStatsSource = {
      element: panel.appendChild(document.createElement("canvas")),
      totals: undefined,
      redraw: vi.fn(),
    };
    const remove = addDrawStatsSource(source);
    renderIndicator();
    expect(source.totals).toBeUndefined();

    fireEvent.click(screen.getByTestId("perf-indicator"));
    Object.assign(source.totals!, { draws: 2, cpuMs: 9, gpuMs: 2, drawCalls: 31, triangles: 4200 });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const cells = [...screen.getByTestId("performance-panels").querySelectorAll("tbody > tr > *")];
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "3D",
      "2",
      "4.5 ms",
      "2.0 ms",
      "31",
      "4.2K",
    ]);

    fireEvent.click(screen.getByTestId("perf-indicator"));
    expect(card()).toBeNull();
    expect(source.totals).toBeUndefined();
    remove();
  });

  it("stops counting frames while nothing happens", () => {
    vi.useFakeTimers();
    renderIndicator();
    const indicator = screen.getByTestId("perf-indicator");
    const wait = (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    wait(2000);
    expect(indicator.textContent).toMatch(/^\d+ fps/);
    wait(5000);
    expect(indicator.textContent).toMatch(/^idle/);
    expect(vi.getTimerCount()).toBe(0);

    fireEvent.wheel(document.body);
    wait(1500);
    expect(indicator.textContent).toMatch(/^\d+ fps/);
  });

  it("closes on a click elsewhere or Escape, unless it is pinned", () => {
    renderIndicator();
    const open = () => {
      fireEvent.click(screen.getByTestId("perf-indicator"));
    };
    open();
    fireEvent.pointerDown(document.body);
    expect(card()).toBeNull();
    open();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(card()).toBeNull();

    open();
    fireEvent.click(screen.getByRole("button", { name: "Keep open" }));
    fireEvent.pointerDown(document.body);
    // A pinned card leaves Escape to the panels
    const onKeyDown = vi.fn();
    window.addEventListener("keydown", onKeyDown);
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", onKeyDown);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0]![0].defaultPrevented).toBe(false);
    expect(card()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(card()).toBeNull();
  });

  it("moves with the pointer that drags its header, and stays inside the window", () => {
    renderIndicator();
    fireEvent.click(screen.getByTestId("perf-indicator"));
    expect(document.activeElement).toBe(card());
    vi.spyOn(card()!, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 40, 300, 200));
    const header = card()!.firstElementChild as HTMLElement;
    header.setPointerCapture = vi.fn();
    header.hasPointerCapture = () => true;
    fireEvent.pointerDown(header, { button: 0, clientX: 600, clientY: 50 });
    fireEvent.pointerMove(header, { clientX: 550, clientY: 90 });
    expect(card()!.style.translate).toBe("-50px 40px");
    fireEvent.pointerMove(header, { clientX: -900, clientY: 90 });
    expect(card()!.style.translate).toBe("-492px 40px");
  });
});
