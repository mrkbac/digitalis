// SPDX-License-Identifier: MPL-2.0

import {
  messagePathSyntaxError,
  modifierDocs,
  MODIFIERS_BY_KIND,
  parseMessagePath,
} from "@digitalis/message-path";

import docs from "./messagePaths";

const texts = [
  ...(docs.tasks ?? []).flatMap((task) => task.steps),
  ...(docs.sections ?? []).flatMap((section) => section.items.map(([, text]) => text)),
];
/** The paths among the `code` in the docs, not bare operators and the like. */
const paths = texts.flatMap((text) =>
  [...text.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1]!)
    .filter((code) => /^[(]*(not )?\/\w/.test(code)),
);

describe("message path docs", () => {
  it("list every function", () => {
    const terms = (docs.sections ?? []).flatMap((section) => section.items.map(([term]) => term));
    const names = Object.values(MODIFIERS_BY_KIND).flatMap((modifiers) => Object.keys(modifiers));
    expect(names).toContain("derivative");
    expect(terms).toEqual(expect.arrayContaining(names.map((name) => `.@${name}`)));
  });

  it.each(paths)("%s is a valid path", (path) => {
    expect(messagePathSyntaxError(path)).toBeUndefined();
  });

  it("use each function in its own example", () => {
    for (const modifiers of Object.values(MODIFIERS_BY_KIND)) {
      for (const name of Object.keys(modifiers)) {
        const { help, example } = modifierDocs(name)!;
        expect(help).toMatch(/^\S.*\.$/);
        const parsed = parseMessagePath(example);
        const used = [
          ...(parsed?.messagePath ?? []).map((part) => part.type === "modifier" && part.name),
          parsed?.modifier,
        ];
        expect(used).toContain(name);
      }
    }
  });
});
