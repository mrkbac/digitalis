/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, render, screen } from "@testing-library/react";
import * as THREE from "three";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { MeasurePanel } from "./MeasurePanel";
import type { Renderer } from "./Renderer";
import type { MeasurementInfo } from "./renderables/MeasurementTool";

type MeasureEvents = { "foxglove.measure-change": object };

function renderPanel({ unavailable }: { unavailable: boolean }) {
  const info: MeasurementInfo = {
    id: 1,
    kind: "distance",
    summary: {
      label: unavailable ? "— (missing transform base)" : "5.000 m",
      segmentLabels: [],
      details: [],
    },
    complete: true,
    unavailable,
  };
  const renderer = {
    measurementTool: {
      kind: "distance",
      measurements: [info],
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    transformTree: { frameList: () => [] },
    on: vi.fn(),
    off: vi.fn(),
  } as unknown as Renderer;
  render(
    <ThemeProvider isDark>
      <MeasurePanel renderer={renderer} />
    </ThemeProvider>,
  );
}

describe("MeasurePanel", () => {
  it("lists a measurement added while it is open", () => {
    const tool = Object.assign(new THREE.EventDispatcher<MeasureEvents>(), {
      kind: "distance",
      measurements: [] as MeasurementInfo[],
    });
    const renderer = {
      measurementTool: tool,
      transformTree: { frameList: () => [] },
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Renderer;
    render(
      <ThemeProvider isDark>
        <MeasurePanel renderer={renderer} />
      </ThemeProvider>,
    );
    expect(screen.queryByText("5.000 m")).toBeNull();

    act(() => {
      tool.measurements = [
        {
          id: 1,
          kind: "distance",
          summary: { label: "5.000 m", segmentLabels: [], details: [] },
          complete: true,
          unavailable: false,
        },
      ];
      tool.dispatchEvent({ type: "foxglove.measure-change" });
    });

    expect(screen.getByText("5.000 m")).toBeInTheDocument();
  });

  it.each([true, false])("copy is disabled iff unavailable=%s", (unavailable) => {
    renderPanel({ unavailable });
    expect(screen.getByRole("button", { name: "Copy" })).toHaveProperty("disabled", unavailable);
    expect(screen.getByRole("button", { name: "Copy all" })).toHaveProperty(
      "disabled",
      unavailable,
    );
  });
});
