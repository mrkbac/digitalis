// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { getAllPanelIds } from "@digitalis/suite-base/util/tabLayout";

import { LAYOUT_VERSION, migratePanelsState } from "./migratePanelsState";

describe("migratePanelsState", () => {
  it("migrates older layouts and stamps the current version", () => {
    const result = migratePanelsState({
      layout: "3D!1" as unknown as LayoutData["layout"],
      globalVariables: {},
      playbackConfig: { speed: 1 },
    });
    expect(result.layout).toEqual({ panels: ["3D!1"] });
    expect(result.configById).toEqual({});
    expect(result.version).toBe(LAYOUT_VERSION);
  });

  it("leaves layouts from a newer version untouched", () => {
    const layout = { future: "shape", first: "3D!1" } as unknown as LayoutData["layout"];
    const configById = { "3D!1": { anything: true } };
    const result = migratePanelsState({
      layout,
      configById,
      globalVariables: {},
      playbackConfig: { speed: 1 },
      version: LAYOUT_VERSION + 1,
    });
    expect(result.layout).toBe(layout);
    expect(result.configById).toBe(configById);
    expect(result.version).toBe(LAYOUT_VERSION + 1);
  });

  it("keeps the accumulated plot of a layout this app saved, but not of a Foxglove one", () => {
    const xAxisOf = (version: number) =>
      migratePanelsState({
        layout: { panels: ["Plot!1"] },
        configById: { "Plot!1": { paths: [], xAxisVal: "custom", timeRange: "latest" } },
        globalVariables: {},
        playbackConfig: { speed: 1 },
        version,
      }).configById["Plot!1"];
    expect(xAxisOf(2)).toEqual({ paths: [], xAxisVal: "custom" });
    expect(xAxisOf(1)).toEqual({ paths: [], xAxisVal: "currentCustom" });
  });

  it("defaults configById for a newer version", () => {
    const result = migratePanelsState({
      layout: undefined,
      globalVariables: {},
      playbackConfig: { speed: 1 },
      version: LAYOUT_VERSION + 1,
    });
    expect(result.configById).toEqual({});
  });

  it("keeps every panel once when Tab panels are stacked at two levels", () => {
    const result = migratePanelsState({
      layout: { panels: ["Tab!a", "Tab!b"] },
      configById: {
        "Tab!a": { tabs: [{ title: "", layout: { panels: ["3D!1"] } }] },
        "Tab!b": { tabs: [{ title: "", layout: { panels: ["Tab!c", "Plot!2"] } }] },
        "Tab!c": { tabs: [{ title: "", layout: { panels: ["Image!3"] } }] },
      },
      globalVariables: {},
      playbackConfig: { speed: 1 },
      version: LAYOUT_VERSION,
    });
    expect(getAllPanelIds(result)).toEqual(["Tab!a", "3D!1", "Tab!c", "Image!3", "Plot!2"]);
  });
});
