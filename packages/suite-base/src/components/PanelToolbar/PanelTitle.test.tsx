/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { PanelTitle } from "./PanelTitle";

const coloredSegments = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.textContent);

describe("PanelTitle", () => {
  it("draws a title that is a current topic as one whole topic", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark>
        <MockMessagePipelineProvider topics={[{ name: "/camera.front", schemaName: "msg" }]}>
          <PanelTitle title="/camera.front" />
        </MockMessagePipelineProvider>
      </ThemeProvider>,
    );

    // Then
    expect(coloredSegments(container)).toEqual(["camera.front"]);
  });

  it("keeps a current topic with a space in its name whole", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark>
        <MockMessagePipelineProvider topics={[{ name: "/camera/front left", schemaName: "msg" }]}>
          <PanelTitle title="/camera/front left" />
        </MockMessagePipelineProvider>
      </ThemeProvider>,
    );

    // Then
    expect(container.textContent).toBe("/camera/front left");
    expect(coloredSegments(container)).toEqual(["camera", "front left"]);
  });

  it("reads titles as message paths without a player", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark>
        <PanelTitle title="/camera.front" />
      </ThemeProvider>,
    );

    // Then
    expect(coloredSegments(container)).toEqual(["camera"]);
  });
});
