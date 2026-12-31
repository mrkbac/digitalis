/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";
import fs from "node:fs";

/** The `.hiddenTab` rule, whose nested one jsdom does not read. */
function hiddenTabCss(): string {
  const css = fs.readFileSync(`${import.meta.dirname}/index.module.css`, "utf8");
  const start = css.indexOf(".hiddenTab {");
  const rule = css.slice(start, css.indexOf("\n}\n", start));
  const [own, nested] = rule.split("& * {");
  return `${own!} } .hiddenTab * { ${nested!}`;
}

describe("hidden tab", () => {
  it("hides descendants that set visibility: visible inline", () => {
    render(
      <>
        <style>{hiddenTabCss()}</style>
        <div className="hiddenTab">
          {/* Like a chart hover bar that shows itself with an inline style. */}
          <div data-testid="bar" style={{ visibility: "visible" }} />
        </div>
      </>,
    );
    expect(getComputedStyle(screen.getByTestId("bar")).visibility).toBe("hidden");
  });

  it("has no size containers, which crash some Chromium versions in a skipped subtree", () => {
    render(
      <>
        <style>{`.gauge { container-type: size; } ${hiddenTabCss()}`}</style>
        <div className="hiddenTab">
          <div data-testid="gauge" className="gauge" />
        </div>
      </>,
    );
    const style = getComputedStyle(screen.getByTestId("gauge"));
    expect(style.getPropertyValue("container-type")).toBe("normal");
  });
});
