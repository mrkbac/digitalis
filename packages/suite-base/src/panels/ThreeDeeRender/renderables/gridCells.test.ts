/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { cellDetails } from "./gridCells";

it("cellDetails lists values first and keeps a recorded value over the place of the same name", () => {
  const details = cellDetails({ cost: 3, row: 9 }, { row: 1, column: 2 });
  expect(Object.entries(details)).toEqual([
    ["cost", 3],
    ["row", 9],
    ["column", 2],
  ]);
});
