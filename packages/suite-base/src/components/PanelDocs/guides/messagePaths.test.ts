// SPDX-License-Identifier: MPL-2.0

import {
  expressionNodes,
  filterModifiers,
  modifierDocs,
  MODIFIERS_BY_KIND,
  parseMessagePath,
} from "@digitalis/message-path";

import docs from "./messagePaths";

describe("message path docs", () => {
  it("list every function", () => {
    const terms = (docs.sections ?? []).flatMap((section) => section.items.map(([term]) => term));
    const names = Object.values(MODIFIERS_BY_KIND).flatMap((modifiers) => Object.keys(modifiers));
    expect(names).toContain("derivative");
    expect(terms).toEqual(expect.arrayContaining(names.map((name) => `.${name}()`)));
  });

  it("use each function in its own example", () => {
    for (const modifiers of Object.values(MODIFIERS_BY_KIND)) {
      for (const name of Object.keys(modifiers)) {
        const { help, example } = modifierDocs(name)!;
        expect(help).toMatch(/^\S.*\.$/);
        const parsed = parseMessagePath(example);
        const [first] = parsed?.messagePath ?? [];
        const calls = first?.type === "expression" ? [...expressionNodes(first.expression)] : [];
        const used = [
          ...(parsed?.messagePath ?? []).flatMap((part) =>
            part.type === "filter"
              ? filterModifiers(part).map((modifier) => modifier.name)
              : part.type === "modifier" && part.name,
          ),
          ...calls.map((node) => node.kind === "call" && node.name),
          parsed?.modifier,
        ];
        expect(used).toContain(name);
      }
    }
  });
});
