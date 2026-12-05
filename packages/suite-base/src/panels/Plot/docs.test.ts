// SPDX-License-Identifier: MPL-2.0

import { stepSettingsPaths } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { DEFAULT_PLOT_CONFIG } from "./constants";
import demo from "./demo";
import docs from "./docs";
import { buildSettingsTree } from "./utils/buildSettingsTree";
import type { PlotConfig } from "./utils/config";

describe("Plot docs", () => {
  // The demo highlights the row each step names; a renamed label must fail here, not silently.
  it.each(docs.tasks!.filter((task) => task.demo != undefined))(
    "every Settings step of '$title' names a row the demo can highlight",
    (task) => {
      const config: PlotConfig = { ...DEFAULT_PLOT_CONFIG, ...demo.config, ...task.demo };
      const tree = buildSettingsTree(config, sharedI18nObject.getFixedT(null, "plot"));
      const paths = stepSettingsPaths(tree, task.steps);
      const unresolved = task.steps.filter(
        (step, index) =>
          (step.includes("**Settings ›") || step.startsWith("Set **")) && paths[index] == undefined,
      );
      expect(unresolved).toEqual([]);
    },
  );

  it("finds a field under the node the previous step opened", () => {
    const config = { ...DEFAULT_PLOT_CONFIG, xAxisVal: "custom" } as PlotConfig;
    const tree = buildSettingsTree(config, sharedI18nObject.getFixedT(null, "plot"));
    expect(
      stepSettingsPaths(tree, ["Open **Settings › X Axis**.", "Set **Value** to **Index**."]),
    ).toEqual([["xAxis"], ["xAxis", "xAxisVal"]]);
  });
});
