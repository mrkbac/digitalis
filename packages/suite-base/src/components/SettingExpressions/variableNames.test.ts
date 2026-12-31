// SPDX-License-Identifier: MPL-2.0

import { renameInExpression } from "./variableNames";

it("keeps a subtraction when its text becomes the name of a variable", () => {
  expect(renameInExpression("$a-1", { from: "a", to: "z" }, { a: 1, "z-1": 2 })).toBe("$z -1");
  expect(renameInExpression("$a-1", { from: "b", to: "a-1" }, { a: 1, b: 2 })).toBe("$a -1");
  expect(renameInExpression("$my-var", { from: "b", to: "my-var" }, { b: 2 })).toBe("$my-var");
});

it("renames only the variable meant", () => {
  const variables = { a: 1, ab: 2, "a-b": 3 };
  expect(renameInExpression("$a + $ab + $a-b + $a-1", { from: "a", to: "z" }, variables)).toBe(
    "$z + $ab + $a-b + $z-1",
  );
});
