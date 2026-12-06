// SPDX-License-Identifier: MPL-2.0

import { initI18n, sharedI18nObject } from "@digitalis/suite-base/i18n";
import { getBuiltin } from "@digitalis/suite-base/panels";

import { stepSettingsPaths, type PanelDocs } from "./PanelDocs";

/** A step that points at a settings row: the guide highlights it, so the row must exist. */
const namesSettingsRow = (step: string) =>
  step.includes("**Settings ›") || /^(Set|Turn on|Turn off|Pick|Choose) \*\*/.test(step);

describe("every panel's guide", () => {
  const panels = getBuiltin(sharedI18nObject.getFixedT(null, "panels")).filter(
    (info) => info.docs != undefined && info.hidden !== true,
  );

  // Named by type: titles are translated, and i18n isn't set up while the tests are collected.
  beforeAll(async () => {
    await initI18n();
  });

  it.each(panels.map((info) => [info.type, info] as const))(
    "%s: settings steps name rows that exist",
    async (_title, info) => {
      const docs: PanelDocs = (await info.docs!()).default;
      const demo = docs.demo ? (await docs.demo()).default : undefined;
      const unresolved = (docs.tasks ?? []).flatMap((task) => {
        // A demo task's steps are checked against the settings as its demo sets them up.
        const config = task.demo ? { ...demo?.config, ...task.demo } : undefined;
        const paths = stepSettingsPaths(docs.settings?.(config) ?? {}, task.steps);
        return task.steps
          .filter((step, index) => namesSettingsRow(step) && paths[index] == undefined)
          .map((step) => `${task.title}: ${step}`);
      });
      expect(unresolved).toEqual([]);
    },
  );

  it.each(panels.map((info) => [info.type, info] as const))(
    "%s: task titles start with a verb, steps are short",
    async (_title, info) => {
      const docs: PanelDocs = (await info.docs!()).default;
      for (const task of docs.tasks ?? []) {
        expect(task.title).toMatch(/^[A-Z][a-z]+ /);
        for (const step of task.steps) {
          // About 15 words: one action per step (AGENTS.md › Writing docs)
          expect(step.split(/\s+/).length).toBeLessThanOrEqual(24);
        }
      }
    },
  );
});
