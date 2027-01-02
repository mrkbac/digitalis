// SPDX-License-Identifier: MPL-2.0

import {
  isOverPrStartupBudget,
  PR_STARTUP_JS_BUDGET_BYTES as PR_BUDGET,
  STARTUP_JS_BUDGET_BYTES,
} from "./startupBudget";

describe("isOverPrStartupBudget", () => {
  it.each([
    ["fits", { base: PR_BUDGET - 2, head: PR_BUDGET }, false],
    ["crosses the PR budget", { base: PR_BUDGET, head: PR_BUDGET + 1 }, true],
    ["adds to a licht over it", { base: PR_BUDGET + 5, head: PR_BUDGET + 6 }, true],
    ["leaves a licht over it as is", { base: PR_BUDGET + 5, head: PR_BUDGET + 5 }, false],
    [
      "shrinks a licht whose build fails",
      { base: STARTUP_JS_BUDGET_BYTES + 5, head: PR_BUDGET + 1 },
      false,
    ],
  ])("when a PR %s", (_name, bytes, expected) => {
    expect(isOverPrStartupBudget(bytes)).toBe(expected);
  });
});
