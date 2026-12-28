/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { render } from "@testing-library/react";

import GraphBuilder from "@digitalis/suite-base/testing/builders/GraphBuilder";

import Graph from "./Graph";

// The vi.mock factories below only read these inside functions, after the module has run
const mockRun = vi.fn();
const mockMakeLayout = vi.fn(() => {
  return { run: mockRun };
});
const mockBoundingBox = vi.fn();
const mockNodes = vi.fn();
const mockPng = vi.fn();
const mockElementsObj = {
  remove: vi.fn(),
  makeLayout: mockMakeLayout,
  boundingBox: mockBoundingBox,
};
const mockOn = vi.fn();
const mockBatch = vi.fn((fn: () => void) => {
  fn();
});
const mockElementsFn = vi.fn(() => {
  return mockElementsObj;
});
const mockAdd = vi.fn();
const mockSetStyle = vi.fn();
const mockFit = vi.fn();
const mockZoom = vi.fn((_level?: number) => 2.5);
const mockCenter = vi.fn();
const mockDestroy = vi.fn();
const mockCyInstance = {
  on: mockOn,
  batch: mockBatch,
  elements: mockElementsFn,
  add: mockAdd,
  style: mockSetStyle,
  fit: mockFit,
  zoom: mockZoom,
  center: mockCenter,
  destroy: mockDestroy,
  nodes: mockNodes,
  png: mockPng,
};

vi.mock("cytoscape", () => ({
  default: Object.assign(
    vi.fn(() => {
      return mockCyInstance;
    }),
    {
      use: vi.fn(),
      warnings: vi.fn(),
    },
  ),
}));

vi.mock("cytoscape-dagre", () => ({ default: {} }));

describe("Graph", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatch.mockImplementation((fn: () => void) => {
      fn();
    });
    mockElementsFn.mockReturnValue(mockElementsObj);
    mockMakeLayout.mockReturnValue({ run: mockRun });
  });

  describe("when rendered", () => {
    it("renders a full-size container div", () => {
      // Given
      const props = GraphBuilder.props();

      // When
      const { container } = render(<Graph {...props} />);

      // Then
      expect(container.firstChild).toHaveStyle({ width: "100%", height: "100%" });
    });
  });

  describe("when mounted", () => {
    it("populates graphRef with fit and resetUserPanZoom functions", () => {
      // Given
      const props = GraphBuilder.props();

      // When
      render(<Graph {...props} />);

      // Then
      expect(props.graphRef.current?.fit).toBeInstanceOf(Function);
      expect(props.graphRef.current?.resetUserPanZoom).toBeInstanceOf(Function);
    });
  });

  describe("when elements are provided", () => {
    it("runs the dagre layout with the given elements", () => {
      // Given
      const elements = GraphBuilder.elements();
      const props = GraphBuilder.props({ elements });

      // When
      render(<Graph {...props} />);

      // Then
      expect(mockBatch).toHaveBeenCalled();
      expect(mockRun).toHaveBeenCalled();
    });

    it("does not blow up a small graph beyond its natural size", () => {
      // Given: fitting two boxes into the panel zooms in 2.5 times

      // When
      render(<Graph {...GraphBuilder.props({ elements: GraphBuilder.elements() })} />);

      // Then
      expect(mockFit).toHaveBeenCalled();
      expect(mockZoom).toHaveBeenLastCalledWith(1);
      expect(mockCenter).toHaveBeenCalled();
    });
  });

  describe("when a position is pressed", () => {
    it("finds the topmost node there by its place in the panel", () => {
      // Given two overlapping nodes, in a panel that starts at 100, 50
      const node = (label: string, x1: number, x2: number) => ({
        data: () => label,
        renderedBoundingBox: () => ({ x1, x2, y1: 0, y2: 20 }),
      });
      const nodes = [node("/gps", 0, 40), node("/imu", 30, 80)];
      mockNodes.mockReturnValue({
        filter: (matches: (item: (typeof nodes)[number]) => boolean) => {
          const found = nodes.filter(matches);
          return { nonempty: () => found.length > 0, last: () => found.at(-1) };
        },
      });
      const props = GraphBuilder.props();
      const { container } = render(<Graph {...props} />);
      vi.spyOn(container.firstElementChild!, "getBoundingClientRect").mockReturnValue(
        new DOMRect(100, 50, 200, 200),
      );

      // Then
      expect(props.graphRef.current!.labelAt(110, 60)).toBe("/gps");
      expect(props.graphRef.current!.labelAt(135, 60)).toBe("/imu");
      expect(props.graphRef.current!.labelAt(110, 80)).toBeUndefined();
    });
  });

  describe("when exported", () => {
    it.each([
      [{ w: 500, h: 300 }, 1500, 900],
      [{ w: 8192, h: 300 }, 4096, 900],
    ])("draws the whole graph of %o in at most %s x %s px", async (size, maxWidth, maxHeight) => {
      const png = new Blob(["png"]);
      mockPng.mockResolvedValue(png);
      mockBoundingBox.mockReturnValue(size);
      const props = GraphBuilder.props();
      render(<Graph {...props} />);

      await expect(props.graphRef.current!.toPng("#123")).resolves.toBe(png);
      expect(mockPng).toHaveBeenCalledWith({
        output: "blob-promise",
        full: true,
        bg: "#123",
        maxWidth,
        maxHeight,
      });
    });
  });
});
