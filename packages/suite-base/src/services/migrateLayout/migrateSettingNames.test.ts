// SPDX-License-Identifier: MPL-2.0

import { migrateSettingNames } from "./migrateSettingNames";

const migrate = (type: string, config: Record<string, unknown>) =>
  migrateSettingNames({ [`${type}!a`]: config })[`${type}!a`];

describe("migrateSettingNames", () => {
  it("renames the settings of a Plot and its series", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true, interpolation: "step", xValue: "/a.t" },
          { value: "1", enabled: true, referenceLineDashed: false },
          { value: "2", enabled: true, referenceLineDashed: true },
          { value: "3", enabled: true, referenceLineDashed: undefined },
        ],
        timeWindow: "sliding",
        playheadPosition: "center",
        timestampFormat: "relativeToNow",
        axisScales: "equal",
        showYAxisGrid: false,
        plotMode: "fft",
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true, lineInterpolation: "step", xValuePath: "/a.t" },
        { value: "1", enabled: true, lineStyle: "solid" },
        { value: "2", enabled: true, lineStyle: "dashed" },
        { value: "3", enabled: true },
      ],
      timeWindowMode: "sliding",
      playbackBarPosition: "center",
      xAxisDisplayMethod: "relativeToNow",
      axisScalesMode: "lockedScales",
      showYAxisGridLines: false,
      plotMode: "fft",
    });
  });

  it("turns the second y axis of a Plot into the first secondary axis", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true, axis: "primary" },
          { value: "/a.y", enabled: true, axis: "secondary" },
        ],
        y2AxisLabel: "m",
        minY2Value: 0,
        maxY2Value: undefined,
        showY2AxisLabels: false,
        showY2AxisGrid: true,
        y2AxisLogScale: true,
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: true, yAxisId: "secondary" },
      ],
      secondaryAxes: [
        {
          id: "secondary",
          label: "m",
          min: 0,
          showTickLabels: false,
          showGridLines: true,
          logScale: true,
        },
      ],
    });
  });

  it("gives a Plot an axis for its secondary series also when the axis had no settings", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.y", enabled: true, axis: "secondary" }] }),
    ).toEqual({
      paths: [{ value: "/a.y", enabled: true, yAxisId: "secondary" }],
      secondaryAxes: [{ id: "secondary" }],
    });
  });

  it("shows series that don't say whether they are on, as Foxglove writes them", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.x" }, { value: "/a.y", enabled: false }] }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: false },
      ],
    });
  });

  it("reads Foxglove's former right y axis", () => {
    expect(
      migrate("Plot", {
        paths: [
          { value: "/a.x", enabled: true },
          { value: "/a.y", enabled: true, useRightYAxis: true },
        ],
        rightYAxis: { label: "m", min: 1 },
      }),
    ).toEqual({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/a.y", enabled: true, yAxisId: "secondary" },
      ],
      secondaryAxes: [{ id: "secondary", label: "m", min: 1 }],
    });
  });

  it("prefers our former setting, which was in use, over an ignored one of the new name", () => {
    expect(
      migrate("Plot", {
        paths: [{ value: "/a.x", enabled: true, axis: "primary", yAxisId: "right" }],
        timeWindow: "sliding",
        timeWindowMode: "automatic",
        minY2Value: 2,
        secondaryAxes: [{ id: "right", label: "m", min: 1 }, { id: "other" }],
      }),
    ).toEqual({
      paths: [{ value: "/a.x", enabled: true }],
      timeWindowMode: "sliding",
      secondaryAxes: [{ id: "right", label: "m", min: 2 }, { id: "other" }],
    });
  });

  it("opens a Foxglove plot of only the latest values as one", () => {
    expect(migrate("Plot", { paths: [], xAxisVal: "custom", timeRange: "latest" })).toEqual({
      paths: [],
      xAxisVal: "currentCustom",
    });
    expect(migrate("Plot", { paths: [], xAxisVal: "timestamp", timeRange: "latest" })).toEqual({
      paths: [],
      xAxisVal: "timestamp",
    });
  });

  it("leaves a panel type named like a property of every object", () => {
    const configById = Object.fromEntries([["__proto__!a", { a: 1 }]]);
    expect(migrateSettingNames(configById)).toEqual(configById);
  });

  it("renames the settings of State Transitions, Gauge and Notes", () => {
    expect(migrate("StateTransitions", { paths: [{ value: "/a.s", display: "step" }] })).toEqual({
      paths: [{ value: "/a.s", displayMode: "step" }],
    });
    expect(migrate("Gauge", { displayMode: "arc" })).toEqual({ style: "dial" });
    expect(migrate("Gauge", { displayMode: "slider" })).toEqual({ style: "bar" });
    expect(migrate("Gauge", { displayMode: "roll" })).toEqual({ style: "roll" });
    expect(migrate("Notes", { text: "# Hi", fontSize: 13 })).toEqual({
      markdown: "# Hi",
      fontSize: 13,
    });
  });

  it("renames the settings of Map and Teleop", () => {
    expect(
      migrate("map", {
        topicStyles: { "/gps": { history: "line", pointSize: 4, trailSeconds: 30 } },
      }),
    ).toEqual({
      topicConfig: { "/gps": { history: "line", pointSize: 8, timeWindowSeconds: 30 } },
    });
    const topicConfig = { "/gps": { pointSize: 8 } };
    expect(migrate("map", { topicStyles: {}, topicConfig })).toEqual({ topicConfig });

    expect(migrate("Teleop", { stopOnRelease: false, stopButton: "x" })).toEqual({
      autoSendStopOnRelease: false,
      gamepadStopButton: "x",
    });
    const stopButton = { field: "linear-x", value: 0 };
    expect(migrate("Teleop", { stopButton })).toEqual({ stopButton });
  });

  it("drops the dash setting left on a series that was a reference line", () => {
    expect(
      migrate("Plot", { paths: [{ value: "/a.x", enabled: true, referenceLineDashed: true }] }),
    ).toEqual({ paths: [{ value: "/a.x", enabled: true }] });
  });

  it("keeps the title a user gave any panel", () => {
    expect(migrate("Extension.panel", { lichtblickPanelTitle: "Speed" })).toEqual({
      foxglovePanelTitle: "Speed",
    });
  });

  it("keeps configs without former names as they are, also when run again", () => {
    const migrated = migrateSettingNames({
      "Plot!a": {
        paths: [{ value: "/a.y", enabled: true, axis: "secondary", interpolation: "step" }],
        timeWindow: "fixed",
      },
      "Gauge!a": { displayMode: "arc" },
      "RosOut!a": { displayMode: "arc" },
    });
    expect(migrated["RosOut!a"]).toEqual({ displayMode: "arc" });
    const again = migrateSettingNames(migrated);
    for (const id of Object.keys(migrated)) {
      expect(again[id]).toBe(migrated[id]);
    }
  });

  it("tolerates malformed configs", () => {
    expect(migrate("Plot", { paths: "none" })).toEqual({ paths: "none" });
    expect(migrate("StateTransitions", { paths: [undefined, 3] })).toEqual({
      paths: [undefined, 3],
    });
  });
});
