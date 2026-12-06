// SPDX-License-Identifier: MPL-2.0

import { stepSettingsPaths } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import docs, { DEMO_UPSIDE_DOWN } from "./docs";

it("Show me highlights the rotation of the camera the task turns, not the first one", () => {
  const task = docs.tasks!.find((t) => t.title.startsWith("Turn a camera"))!;
  const paths = stepSettingsPaths(docs.settings!(task.demo), task.steps);
  expect(paths[1]?.slice(-2)).toEqual([DEMO_UPSIDE_DOWN, "rotation"]);
});
