/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { renderHook } from "@testing-library/react";

import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { CurrentCustomDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/CurrentCustomDatasetsBuilder";
import { CustomDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/CustomDatasetsBuilder";
import { TimestampDatasetsBuilder } from "@digitalis/suite-base/panels/Plot/builders/TimestampDatasetsBuilder";
import PlotBuilder from "@digitalis/suite-base/testing/builders/PlotBuilder";

import usePlotDataHandling from "./usePlotDataHandling";
import { IndexDatasetsBuilder } from "../builders/IndexDatasetsBuilder";

vi.mock("@digitalis/message-path", () => ({
  parseMessagePath: vi.fn(),
}));

vi.mock(
  "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems",
  () => ({
    fillInGlobalVariablesInPath: vi.fn(),
  }),
);

vi.mock("@digitalis/suite-base/util/plotColors", () => ({
  getLineColor: vi.fn(function (color: string | undefined, idx: number) {
    return color ?? `default-color-${idx}`;
  }),
}));

global.Worker = vi.fn().mockImplementation(function () {
  return {
    addEventListener: vi.fn(),
    onmessage: undefined,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
});

describe("usePlotDataHandling hook", () => {
  const globalVariables: GlobalVariables = {};

  it("should create an IndexDatasetsBuilder for 'index' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "index",
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(IndexDatasetsBuilder);
  });

  it("should create a TimestampDatasetsBuilder for 'timestamp' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "timestamp",
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(TimestampDatasetsBuilder);
  });

  it("should create a CurrentCustomDatasetsBuilder for 'currentCustom' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "currentCustom",
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(CurrentCustomDatasetsBuilder);
  });

  it.each(["timestamp", "custom"] as const)(
    "creates a new builder when switching back to '%s', as the old one is destroyed",
    (xAxisVal) => {
      const { result, rerender, unmount } = renderHook(
        (config) => usePlotDataHandling(config, globalVariables),
        { initialProps: PlotBuilder.config({ xAxisVal }) },
      );
      const first = result.current.datasetsBuilder;

      rerender(PlotBuilder.config({ xAxisVal: "index" }));
      rerender(PlotBuilder.config({ xAxisVal }));

      expect(result.current.datasetsBuilder).toBeInstanceOf(first.constructor);
      expect(result.current.datasetsBuilder).not.toBe(first);
      expect(unmount).not.toThrow();
    },
  );

  it("should create a CustomDatasetsBuilder for 'custom' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "custom",
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(CustomDatasetsBuilder);
  });

  it("should handle empty xAxisPath gracefully for 'currentCustom' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "currentCustom",
      xAxisPath: { value: "", enabled: true },
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(CurrentCustomDatasetsBuilder);
  });

  it("should handle missing xAxisPath gracefully for 'custom' xAxisVal", () => {
    const config = PlotBuilder.config({
      xAxisVal: "custom",
      xAxisPath: undefined,
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.datasetsBuilder).toBeInstanceOf(CustomDatasetsBuilder);
  });

  it("should throw error when xAxisPath is unsupported", () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(function () {});
    const config = PlotBuilder.config({
      xAxisVal: "unsupportedMode" as any,
      xAxisPath: undefined,
    });

    expect(() => renderHook(() => usePlotDataHandling(config, globalVariables))).toThrow(
      `unsupported mode: ${config.xAxisVal}`,
    );
    consoleErrorSpy.mockRestore();
  });

  it("should generate correct colors and labels for datasets", () => {
    const config = PlotBuilder.config({
      paths: [
        PlotBuilder.path({
          color: BasicBuilder.string(),
          enabled: true,
          label: BasicBuilder.string(),
          timestampMethod: "receiveTime",
        }),
        PlotBuilder.path({
          color: BasicBuilder.string(),
          enabled: true,
          label: BasicBuilder.string(),
          timestampMethod: "receiveTime",
        }),
      ],
    });

    const { result } = renderHook(() => usePlotDataHandling(config, globalVariables));

    expect(result.current.colorsByDatasetIndex).toEqual({
      0: config.paths[0]?.color,
      1: config.paths[1]?.color,
    });
    expect(result.current.labelsByDatasetIndex).toEqual({
      0: config.paths[0]?.label,
      1: config.paths[1]?.label,
    });
  });
});
