/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import VariableSliderPanel from "@digitalis/suite-base/panels/VariableSlider";
import PanelSetup from "@digitalis/suite-base/stories/PanelSetup";

describe("VariableSliderPanel", () => {
  it.each([
    { sliderProps: { min: 0, max: 5, step: 0.1 }, value: 3, shown: "3.0" },
    { sliderProps: { min: 0, max: 10.5, step: 1 }, value: 3, shown: "3.0" },
    { sliderProps: { min: -2, max: 2, step: 1 }, value: -1, shown: "-1" },
    // Finer than the slider: exactly as it was set
    { sliderProps: { min: 0, max: 7, step: 1 }, value: 0.12345678, shown: "0.12345678" },
    { sliderProps: { min: 0, max: 7, step: 1 }, value: 1e-7, shown: "1e-7" },
  ])("shows $value as $shown", ({ sliderProps, value, shown }) => {
    render(
      <PanelSetup fixture={{ globalVariables: { speed: value } }}>
        <VariableSliderPanel overrideConfig={{ sliderProps, globalVariableName: "speed" }} />
      </PanelSetup>,
    );
    expect(screen.getByText(shown)).toBeDefined();
  });
});
