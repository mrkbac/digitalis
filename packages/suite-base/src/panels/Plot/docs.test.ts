// SPDX-License-Identifier: MPL-2.0

import { stepSettingsPaths } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import docs from "./docs";

it("finds a field under the node the previous step opened", () => {
  const tree = docs.settings!({ xAxisVal: "custom" });
  expect(
    stepSettingsPaths(tree, ["Open **Settings › X Axis**.", "Set **Value** to **Index**."]),
  ).toEqual([["xAxis"], ["xAxis", "xAxisVal"]]);
});
