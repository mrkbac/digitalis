// SPDX-License-Identifier: MPL-2.0

import { TFunction } from "i18next";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { panelButtons } from "@digitalis/suite-base/i18n/en/panelButtons";

import { getBuiltin } from "./index";

/** The order of DESIGN.md, "Panels: where things are", by title. */
const TOOL_ORDER = [
  // Go
  "Go back",
  "Previous match",
  "Next match",
  // View
  "Reset view",
  "Zoom to data",
  "Zoom tool",
  "3D camera",
  // Measure
  "Measure",
  "Measure between frames",
  // Show
  "Legend",
  "Show flat list",
  "Group by namespace",
  "Change arrangement",
  "Show title bars",
  "Expand all",
  "Collapse all",
  "Compare",
  "Snapshots",
  // Find
  "Search fields and values",
  // Add
  "Add panel",
  "New tab",
  "New script",
  "Publish",
];

const panels = await Promise.all(
  getBuiltin(((key: string) => key) as unknown as TFunction<"panels">).map(async (info) => ({
    name: info.type,
    buttons: Object.values((await info.docs()).default.buttons ?? {}),
  })),
);
const titleOf = (button: PanelButton) => panelButtons[button.id].title;

describe("panel buttons", () => {
  it("finds the panels' declarations", () => {
    expect(panels.filter(({ buttons }) => buttons.length > 0).length).toBeGreaterThan(15);
  });

  it.each(panels)("$name puts its tools in the order of DESIGN.md", ({ buttons }) => {
    const tools = buttons
      .filter(({ placement }) => placement === "toolbar")
      .map((button) => titleOf(button));
    expect(tools.filter((title) => !TOOL_ORDER.includes(title))).toEqual([]);
    expect(tools).toEqual(tools.toSorted((a, b) => TOOL_ORDER.indexOf(a) - TOOL_ORDER.indexOf(b)));
  });

  it("gives an action the same icon in every panel", () => {
    const seen = new Map<string, { icon: string; name: string }>();
    const differences: string[] = [];
    for (const { name, buttons } of panels) {
      for (const button of buttons) {
        const title = titleOf(button);
        const icon = button.icon.displayName ?? button.icon.name;
        const first = seen.get(title);
        if (first == undefined) {
          seen.set(title, { icon, name });
        } else if (first.icon !== icon) {
          differences.push(`"${title}": ${first.icon} in ${first.name}, ${icon} in ${name}`);
        }
      }
    }
    expect(differences).toEqual([]);
  });

  it("names removing, copying and closing the same way everywhere", () => {
    const iconOf = (button: PanelButton) => button.icon.displayName ?? button.icon.name;
    const wrong = panels.flatMap(({ name, buttons }) =>
      buttons.flatMap((button) => {
        const title = titleOf(button);
        const expected = /^(Delete|Remove|Clear all)\b/.test(title)
          ? "DeleteIcon"
          : /^Copy\b/.test(title)
            ? "CopyIcon"
            : /^Download\b/.test(title)
              ? "DownloadIcon"
              : /^(Close|Stop comparing)\b/.test(title)
                ? "CloseIcon"
                : undefined;
        return expected == undefined || iconOf(button) === expected
          ? []
          : [`${name}: "${title}" uses ${iconOf(button)}`];
      }),
    );
    expect(wrong).toEqual([]);
  });
});
