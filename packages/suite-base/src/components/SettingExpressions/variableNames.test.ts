// SPDX-License-Identifier: MPL-2.0

import { renameInExpression } from "./variableNames";

it("renames only the variable meant", () => {
  const variables = { a: 1, ab: 2, "a-b": 3 };
  expect(renameInExpression("$a + $ab + $a-b + $a-1", { from: "a", to: "z" }, variables)).toBe(
    "$z + $ab + $a-b + $z-1",
  );
});
