/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import type { ComponentProps } from "react";
import "@testing-library/jest-dom/vitest";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import { panelMenuItems } from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { downloadFiles } from "@digitalis/suite-base/util/download";

import { CursorCoordinates, type MapExportSource, MapToolbar } from "./MapToolbar";
import type { SavedMeasurement } from "./measure";

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));
vi.mock("@digitalis/suite-base/util/download", () => ({ downloadFiles: vi.fn() }));
vi.mock("maplibre-gl", () => ({
  NavigationControl: class {
    #element = document.createElement("div");
    public onAdd() {
      this.#element.innerHTML = `<button title="Reset"></button>`;
      return this.#element;
    }
    public onRemove() {
      this.#element.remove();
    }
  },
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
    getZoom: () => 10,
    getMinZoom: () => 0,
    getMaxZoom: () => 22,
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
    getLayer: (): unknown => undefined,
    getTerrain: () => undefined,
    queryTerrainElevation: () => undefined,
    queryRenderedFeatures: (): unknown[] => [],
    unproject: ([x, y]: [number, number]) => {
      const lngLat = { lng: x / 10, lat: y / 10 };
      return { ...lngLat, wrap: () => lngLat };
    },
    project: () => ({ dist: () => 1000 }),
  };
  const emit = (type: string, lng: number, lat: number, originalEvent = {}) => {
    act(() => {
      for (const listener of listeners.get(type) ?? []) {
        const lngLat = { lng, lat };
        listener({ lngLat, point: { x: lng, y: lat }, originalEvent, preventDefault: vi.fn() });
      }
    });
  };
  const click = (lng: number, lat: number) => {
    emit("click", lng, lat);
  };
  /** What is drawn under the pointer */
  const setHandle = (properties: { m: number; kind: string; i: number }) => {
    map.getLayer = () => ({});
    map.queryRenderedFeatures = () => [{ properties }];
  };
  return { map: map as unknown as MapLibreMap, click, emit, setHandle, container };
}

const onGoTo = vi.fn();
const PANEL_ID = "map!a";

/** A panel without data */
const exportSource: MapExportSource = {
  isLoading: () => false,
  isEmpty: () => true,
  read: async () => ({ data: { tracks: [], features: [] }, thinnedTopics: [] }),
  toPng: async () => new Blob(),
};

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
          onGoTo={onGoTo}
          onOpenFile={vi.fn()}
          onFitToData={undefined}
          recenter={undefined}
          exportSource={exportSource}
          savedMeasurements={[]}
          saveMeasurements={vi.fn()}
        />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Measuring tools" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Measure distance and area" }));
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

describe("MapToolbar measuring tools", () => {
  function setup() {
    const { map, click } = fakeMap();
    render(
      <ThemeProvider isDark>
        <MapToolbar
          map={map}
          units="metric"
          showCoordinates={false}
          setMeasureData={vi.fn()}
          measuringRef={{ current: false }}
          onFitToData={undefined}
          recenter={undefined}
          onGoTo={onGoTo}
          onOpenFile={vi.fn()}
          exportSource={exportSource}
          savedMeasurements={[]}
          saveMeasurements={vi.fn()}
        />
      </ThemeProvider>,
    );
    const toolsButton = () => screen.getByRole("button", { name: "Measuring tools" });
    const pick = (name: string) => {
      fireEvent.click(toolsButton());
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name }));
    };
    return { click, toolsButton, pick };
  }

  it("marks the button while a tool is on, and turns it off from the card or the menu", () => {
    const { toolsButton, pick } = setup();
    expect(toolsButton()).toHaveAttribute("aria-pressed", "false");

    pick("Measure angle");
    expect(toolsButton()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Stop measuring" }));
    expect(toolsButton()).toHaveAttribute("aria-pressed", "false");

    pick("Pin points");
    pick("Pin points");
    expect(toolsButton()).toHaveAttribute("aria-pressed", "false");
  });

  it("says what height needs without terrain, and offers to clear only what is there", () => {
    const { click, toolsButton, pick } = setup();
    fireEvent.click(toolsButton());
    const height = screen.getByRole("menuitemcheckbox", { name: /^Measure height difference/ });
    expect(height).toHaveAttribute("aria-disabled", "true");
    expect(height).toHaveTextContent("Turn on 3D terrain");
    expect(screen.queryByRole("menuitem", { name: "Clear all measurements" })).toBeNull();
    fireEvent.keyDown(height, { key: "Escape" });

    pick("Pin points");
    click(1, 1);
    fireEvent.click(toolsButton());
    expect(screen.getByRole("menuitem", { name: "Clear all measurements" })).toBeInTheDocument();
  });
});

describe("MapToolbar Re-center button", () => {
  const recenterButton = () => screen.queryByRole("button", { name: "Re-center" });
  function setup(recenter: ComponentProps<typeof MapToolbar>["recenter"]) {
    render(
      <ThemeProvider isDark>
        <MapToolbar
          map={fakeMap().map}
          units="metric"
          showCoordinates={false}
          setMeasureData={vi.fn()}
          measuringRef={{ current: false }}
          onGoTo={onGoTo}
          onOpenFile={vi.fn()}
          onFitToData={undefined}
          recenter={recenter}
          exportSource={exportSource}
          savedMeasurements={[]}
          saveMeasurements={vi.fn()}
        />
      </ThemeProvider>,
    );
  }

  it("is there only while a topic is followed", () => {
    setup(undefined);
    expect(recenterButton()).toBeNull();
  });

  it("can't be pressed while the map is on the topic", () => {
    setup({ isPaused: false, onClick: vi.fn() });
    expect(recenterButton()).toBeDisabled();
  });

  it("goes back to the topic once the map was moved away", () => {
    const onClick = vi.fn();
    setup({ isPaused: true, onClick });
    fireEvent.click(recenterButton()!);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("MapToolbar context menu", () => {
  function setup(source = exportSource) {
    const { map, container, ...pointer } = fakeMap();
    const setMeasureData = vi.fn();
    const panel = document.createElement("div");
    panel.className = PANEL_ROOT_CLASS_NAME;
    panel.dataset.panelId = PANEL_ID;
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
          onGoTo={onGoTo}
          onOpenFile={vi.fn()}
          onFitToData={undefined}
          recenter={undefined}
          exportSource={source}
          savedMeasurements={[]}
          saveMeasurements={vi.fn()}
        />
      </ThemeProvider>,
      { container: root },
    );
    const rightClick = () => {
      const at = { button: 2, clientX: 27.82234375, clientY: 203.701125 };
      fireEvent.mouseDown(container, at);
      fireEvent.mouseUp(container, at);
    };
    return { rightClick, setMeasureData, ...pointer };
  }

  type Drawn = {
    features: { geometry: { coordinates: number[] }; properties: { kind: string; m: number } }[];
  };
  const points = (setMeasureData: ReturnType<typeof vi.fn>) =>
    (setMeasureData.mock.lastCall![0] as Drawn).features.filter(
      (f) => f.properties.kind === "vertex",
    );
  const itemNames = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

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

  it("starts measuring at the right-clicked position", () => {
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

  it("opens while measuring, adds no point, and finishes the measurement", () => {
    // Given a distance with two points being drawn
    const { rightClick, setMeasureData, click } = setup();
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    click(30, 30);

    // When the map is right-clicked
    rightClick();

    // Then the menu offers to finish and to copy, and the points are the same
    expect(itemNames()).toEqual([
      "Finish measurement",
      expect.stringMatching(/^Copy coordinates/),
      expect.stringMatching(/^Copy plus code/),
      "Copy Google Maps link",
    ]);
    expect(points(setMeasureData)).toHaveLength(2);

    // When finished from the menu, then the tool draws no further
    fireEvent.click(screen.getByRole("menuitem", { name: "Finish measurement" }));
    expect(screen.queryByRole("button", { name: "Finish (Enter)" })).toBeNull();
    expect(points(setMeasureData)).toHaveLength(2);
  });

  it("offers what acts on the pressed spot, and copying the image", () => {
    const { rightClick } = setup();
    rightClick();
    expect(itemNames()).toEqual([
      expect.stringMatching(/^Copy coordinates/),
      expect.stringMatching(/^Copy plus code/),
      "Copy Google Maps link",
      "Measure from here",
      "Copy image",
    ]);
  });

  it("doesn't offer to finish a measurement of one point", () => {
    const { rightClick } = setup();
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    rightClick();
    expect(itemNames()).not.toContain("Finish measurement");
  });

  it("lists downloads in the More menu once there is something to save", () => {
    // Given no data: only the picture and a place to go to
    const { rightClick, click } = setup();
    const ids = () => panelMenuItems(PANEL_ID).map(({ button }) => button.id);
    expect(ids()).toEqual(["mapGoTo", "mapOpenFile", "mapCopyImage", "mapSavePng"]);

    // When a measurement is drawn, then it can be downloaded
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    click(30, 30);
    expect(ids()).toEqual([
      "mapGoTo",
      "mapOpenFile",
      "mapCopyImage",
      "mapSavePng",
      "mapDownloadGeoJson",
      "mapDownloadGpx",
      "mapDownloadKml",
    ]);
  });

  it("waits with downloads while tracks are loading", () => {
    setup({ ...exportSource, isEmpty: () => false, isLoading: () => true });
    const kml = panelMenuItems(PANEL_ID).find(({ button }) => button.id === "mapDownloadKml");
    expect(kml?.disabled).toBe(true);
  });

  it("tells when a download fails or lacks positions", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const downloadGpx = () => {
      panelMenuItems(PANEL_ID)
        .find(({ button }) => button.id === "mapDownloadGpx")
        ?.onClick();
    };
    const read = vi.fn<MapExportSource["read"]>();
    setup({ ...exportSource, isEmpty: () => false, read });

    read.mockRejectedValueOnce(new Error("The recording closed"));
    downloadGpx();
    await vi.waitFor(() => {
      expect(showToast).toHaveBeenLastCalledWith("The download failed: The recording closed", {
        variant: "error",
      });
    });

    const segments = [[{ position: [1, 2], time: undefined }]];
    read.mockResolvedValueOnce({
      data: { tracks: [{ name: "/gps/fix", color: "#ff0000", segments }], features: [] },
      thinnedTopics: ["/gps/fix"],
    });
    downloadGpx();
    await vi.waitFor(() => {
      expect(showToast).toHaveBeenLastCalledWith(expect.stringContaining("/gps/fix"), {
        variant: "warning",
      });
    });
    expect(downloadFiles).toHaveBeenCalledTimes(1);
  });

  it("goes to entered coordinates and pins them, but not to something else", () => {
    const { setMeasureData } = setup();
    act(() => {
      panelMenuItems(PANEL_ID)
        .find(({ button }) => button.id === "mapGoTo")
        ?.onClick();
    });
    const input = screen.getByRole("textbox", { name: "Coordinates or plus code" });

    fireEvent.change(input, { target: { value: "somewhere" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByText(/^Not a position/)).toBeInTheDocument();
    expect(onGoTo).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "47.5, 8.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onGoTo).toHaveBeenCalledExactlyOnceWith([8.25, 47.5]);
    expect(points(setMeasureData).map((f) => f.geometry.coordinates)).toEqual([[8.25, 47.5]]);
    expect(input).not.toBeInTheDocument();
  });

  it("deletes the pressed point from the menu", () => {
    const { rightClick, setMeasureData, click, setHandle } = setup();
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    click(30, 30);
    const { m } = points(setMeasureData)[0]!.properties;
    setHandle({ m, kind: "vertex", i: 0 });
    rightClick();
    expect(points(setMeasureData)).toHaveLength(2);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete point" }));
    expect(points(setMeasureData).map((f) => f.geometry.coordinates)).toEqual([[30, 30]]);
  });

  it("inserts a point on a midpoint when it is tapped or dragged, not when it is pressed", () => {
    const { rightClick, setMeasureData, click, emit, setHandle } = setup();
    rightClick();
    fireEvent.click(screen.getByRole("menuitem", { name: "Measure from here" }));
    click(30, 30);
    const { m } = points(setMeasureData)[0]!.properties;
    setHandle({ m, kind: "mid", i: 0 });
    const oneFinger = { touches: [{}] };

    // A long press: the menu takes the click
    emit("touchstart", 10, 10, oneFinger);
    emit("touchend", 10, 10);
    expect(points(setMeasureData)).toHaveLength(2);

    emit("touchstart", 10, 10, oneFinger);
    emit("touchend", 10, 10);
    click(10, 10);
    expect(points(setMeasureData)).toHaveLength(3);

    emit("touchstart", 12, 12, oneFinger);
    emit("touchmove", 13, 13);
    emit("touchmove", 14, 14);
    emit("touchend", 14, 14);
    expect(points(setMeasureData)).toHaveLength(4);
    expect(points(setMeasureData)[1]!.geometry.coordinates).toEqual([14, 14]);
  });
});

describe("MapToolbar saved measurements", () => {
  function setup(saved: SavedMeasurement[]) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { map, click } = fakeMap();
    const setMeasureData = vi.fn();
    const saveMeasurements = vi.fn();
    render(
      <ThemeProvider isDark>
        <MapToolbar
          map={map}
          units="metric"
          showCoordinates={false}
          setMeasureData={setMeasureData}
          measuringRef={{ current: false }}
          onFitToData={undefined}
          recenter={undefined}
          exportSource={exportSource}
          onOpenFile={vi.fn()}
          onGoTo={onGoTo}
          savedMeasurements={saved}
          saveMeasurements={saveMeasurements}
        />
      </ThemeProvider>,
    );
    const wait = () => {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    };
    return { click, setMeasureData, saveMeasurements, wait };
  }
  const area: SavedMeasurement = {
    tool: "distance",
    points: [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
    closed: true,
  };

  it("draws the layout's measurements without saving them again, and clears them", () => {
    const { setMeasureData, saveMeasurements, wait } = setup([area]);
    const { features } = setMeasureData.mock.lastCall![0] as {
      features: { geometry: { type: string } }[];
    };
    expect(features[0]!.geometry.type).toBe("Polygon");
    wait();
    expect(saveMeasurements).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Measuring tools" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear all measurements" }));
    wait();
    expect(saveMeasurements).toHaveBeenCalledExactlyOnceWith([]);
  });

  it("saves pins and lines once they rest, but not a single point of a line", () => {
    const { click, saveMeasurements, wait } = setup([area]);
    fireEvent.click(screen.getByRole("button", { name: "Measuring tools" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Measure distance and area" }));
    click(5, 5);
    wait();
    expect(saveMeasurements).toHaveBeenLastCalledWith([area]);
    click(6, 6);
    click(7, 7);
    expect(saveMeasurements).toHaveBeenCalledTimes(1);
    wait();
    expect(saveMeasurements).toHaveBeenCalledTimes(2);
    const line = {
      tool: "distance",
      points: [
        [5, 5],
        [6, 6],
        [7, 7],
      ],
    };
    expect(saveMeasurements).toHaveBeenLastCalledWith([area, line]);

    fireEvent.click(screen.getByRole("button", { name: "Measuring tools" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Pin points" }));
    click(9, 9);
    wait();
    expect(saveMeasurements).toHaveBeenLastCalledWith([
      area,
      line,
      { tool: "point", points: [[9, 9]] },
    ]);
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
