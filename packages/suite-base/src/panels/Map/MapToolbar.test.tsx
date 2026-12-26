/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import "@testing-library/jest-dom/vitest";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { CursorCoordinates, MapToolbar } from "./MapToolbar";

vi.mock("maplibre-gl", () => ({
  Marker: class {
    #at: [number, number] = [0, 0];
    #element = document.createElement("div");
    public setLngLat(at: [number, number]) {
      this.#at = at;
      return this;
    }
    public getLngLat() {
      return { lng: this.#at[0], lat: this.#at[1] };
    }
    public getElement() {
      return this.#element;
    }
    public addTo() {
      return this;
    }
    public remove() {}
  },
}));

/** A map that hosts the toolbar and lets the test click points onto it. */
function fakeMap() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const container = document.createElement("div");
  document.body.append(container);
  const map = {
    on: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    off: (type: string, listener: (event: unknown) => void) => {
      listeners.get(type)?.delete(listener);
    },
    addControl: (control: { onAdd: () => HTMLElement }) => {
      container.append(control.onAdd());
    },
    hasControl: () => false,
    removeControl: vi.fn(),
    getCanvasContainer: () => container,
    getContainer: () => container,
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
    getLayer: () => undefined,
    getTerrain: () => undefined,
    queryTerrainElevation: () => undefined,
    queryRenderedFeatures: () => [],
    unproject: ([x, y]: [number, number]) => {
      const lngLat = { lng: x / 10, lat: y / 10 };
      return { ...lngLat, wrap: () => lngLat };
    },
    project: () => ({ dist: () => 1000 }),
  };
  const click = (lng: number, lat: number) => {
    act(() => {
      for (const listener of listeners.get("click") ?? []) {
        listener({ lngLat: { lng, lat }, point: { x: lng, y: lat }, originalEvent: {} });
      }
    });
  };
  return { map: map as unknown as MapLibreMap, click, container };
}

describe("MapToolbar result card", () => {
  function setup() {
    const { map, click } = fakeMap();
    const setMeasureData = vi.fn();
    render(
      <ThemeProvider isDark>
        <MapToolbar
          map={map}
          units="metric"
          showCoordinates={false}
          setMeasureData={setMeasureData}
          measuringRef={{ current: false }}
          onFitToData={undefined}
        />
      </ThemeProvider>,
    );
    // jsdom has no layout, so the tools are folded into one button
    fireEvent.click(screen.getByRole("button", { name: "Measuring tools" }));
    fireEvent.click(screen.getByRole("button", { name: "Measure distance and area" }));
    return { click, setMeasureData };
  }

  /** Points of the drawn measurements, from the data last handed to the map. */
  function drawnPoints(setMeasureData: ReturnType<typeof vi.fn>): number {
    const data = setMeasureData.mock.lastCall?.[0] as
      | { features: { properties: { kind?: string } }[] }
      | undefined;
    return data?.features.filter((f) => f.properties.kind === "vertex").length ?? 0;
  }

  it("finishes, undoes the last point, and deletes the measurement from its buttons", () => {
    // Given a distance measurement with three points being drawn
    const { click, setMeasureData } = setup();
    click(0, 0);
    click(0.001, 0);
    click(0.001, 0.001);
    expect(drawnPoints(setMeasureData)).toBe(3);

    // When Undo last point is pressed
    fireEvent.click(screen.getByRole("button", { name: "Undo last point (Backspace)" }));

    // Then the last point is gone
    expect(drawnPoints(setMeasureData)).toBe(2);

    // When Finish is pressed
    fireEvent.click(screen.getByRole("button", { name: "Finish (Enter)" }));

    // Then drawing ends: the next click starts a new measurement, the card offers only Delete
    expect(screen.queryByRole("button", { name: "Finish (Enter)" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo last point (Backspace)" })).toBeNull();

    // When Delete measurement is pressed
    fireEvent.click(screen.getByRole("button", { name: "Delete measurement (Delete)" }));

    // Then the measurement is removed
    expect(drawnPoints(setMeasureData)).toBe(0);
    expect(screen.queryByRole("button", { name: "Delete measurement (Delete)" })).toBeNull();
  });

  it("can't finish a measurement of one point", () => {
    // Given a measurement with its first point
    const { click } = setup();
    click(0, 0);

    // Then Finish waits for a second point
    expect(screen.getByRole("button", { name: "Finish (Enter)" })).toBeDisabled();
  });
});

describe("MapToolbar context menu", () => {
  function setup() {
    const { map, container } = fakeMap();
    const setMeasureData = vi.fn();
    const panel = document.createElement("div");
    panel.className = PANEL_ROOT_CLASS_NAME;
    const root = document.createElement("div");
    panel.append(container, root);
    document.body.append(panel);
    render(
      <ThemeProvider isDark>
        <MapToolbar
          map={map}
          units="metric"
          showCoordinates={false}
          setMeasureData={setMeasureData}
          measuringRef={{ current: false }}
          onFitToData={undefined}
        />
      </ThemeProvider>,
      { container: root },
    );
    const rightClick = () => {
      const at = { button: 2, clientX: 27.82234375, clientY: 203.701125 };
      fireEvent.mouseDown(container, at);
      fireEvent.mouseUp(container, at);
    };
    return { rightClick, setMeasureData };
  }

  it.each([
    [/^Copy coordinates/, "20.3701125, 2.7822344"],
    [/^Copy plus code/, "7FG49QCJ+2VX"],
    [
      /^Copy Google Maps link/,
      "https://www.google.com/maps/search/?api=1&query=20.3701125%2C2.7822344",
    ],
  ])("copies the right-clicked position: %s", async (name, text) => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const { rightClick } = setup();
    rightClick();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name }));
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
  });

  it("starts measuring at the right-clicked position, then leaves right-clicks to the tool", () => {
    const { rightClick, setMeasureData } = setup();
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    const data = setMeasureData.mock.lastCall![0] as {
      features: { geometry: { coordinates: number[] } }[];
    };
    expect(data.features[0]!.geometry.coordinates[0]).toBeCloseTo(2.782234375);
    expect(data.features[0]!.geometry.coordinates[1]).toBeCloseTo(20.3701125);
    expect(screen.getByRole("button", { name: "Finish (Enter)" })).toBeInTheDocument();
  });
});

describe("CursorCoordinates", () => {
  it("updates once per frame, adds the slope when the cursor rests, and copies from a button", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let onMove: ((event: MapMouseEvent) => void) | undefined;
    const queryTerrainElevation = vi.fn(([lng]: [number, number]) => lng * 1000);
    const map = {
      on: (_type: string, listener: typeof onMove) => {
        onMove = listener;
      },
      off: vi.fn(),
      getTerrain: () => ({ exaggeration: 1 }),
      queryTerrainElevation,
    };
    render(
      <ThemeProvider isDark>
        <CursorCoordinates map={map as unknown as MapLibreMap} units="metric" />
      </ThemeProvider>,
    );

    act(() => {
      for (let i = 1; i <= 5; i++) {
        onMove!({ lngLat: { lng: i / 1000, lat: 0 } } as MapMouseEvent);
      }
      vi.advanceTimersToNextFrame();
    });
    // Five moves in one frame: one update with one elevation query, at the last position
    expect(queryTerrainElevation).toHaveBeenCalledTimes(1);
    const readout = screen.getByRole("button", { name: /0\.0050000/ });
    expect(readout.textContent).not.toMatch(/slope/);

    act(() => {
      vi.advanceTimersByTime(200);
    });
    // Resting: four more queries for the slope
    expect(queryTerrainElevation).toHaveBeenCalledTimes(5);
    expect(readout.textContent).toMatch(/slope/);

    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    await act(async () => {
      fireEvent.click(readout);
    });
    expect(writeText).toHaveBeenCalledWith("0.0000000, 0.0050000");
  });
});
