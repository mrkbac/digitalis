// SPDX-License-Identifier: MPL-2.0

import { messagePathSyntaxError } from "@digitalis/message-path";

import { GUIDE_PAGES } from "./index";

// Keys and gestures belong in the declared shortcuts, which the guide lists.
const INPUT_WORDS =
  /\b(esc|escape|enter|backspace|ctrl|cmd|shift-\w+|alt-\w+|right-click|double-click)\b|⌘/i;

describe("general guide pages", () => {
  it.each(GUIDE_PAGES.map((page) => [page.title, page] as const))(
    "%s follows the writing rules",
    async (_title, page) => {
      const docs = (await page.docs!()).default;
      expect(docs.intro.length).toBeLessThan(140);

      const tasks = docs.tasks ?? [];
      const steps = tasks.flatMap((task) => task.steps);
      const facts = (docs.sections ?? []).flatMap((section) => section.items);
      for (const { title } of tasks) {
        expect(title).toMatch(/^[A-Z][a-z]+ /);
      }
      for (const step of steps) {
        expect(step.split(/\s+/).length).toBeLessThanOrEqual(24);
      }
      const texts = [docs.intro, ...steps, ...facts.map(([, text]) => text)];
      for (const text of [...texts, ...facts.map(([term]) => term)]) {
        expect(text).not.toMatch(INPUT_WORDS);
      }

      const paths = texts.flatMap((text) =>
        [...text.matchAll(/`([^`]+)`/g)]
          .map((match) => match[1]!)
          .filter((code) => /^[(]*(not )?\/\w/.test(code)),
      );
      expect(paths.filter((path) => messagePathSyntaxError(path) != undefined)).toEqual([]);
    },
  );
});
