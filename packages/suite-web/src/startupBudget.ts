// SPDX-License-Identifier: MPL-2.0

/**
 * Upper bound for the JS the web app loads before its first render: the entry chunk plus the
 * chunks index.tsx imports while starting (named "startup-*"). The build fails above it, so a
 * shared module that pulls in a panel's heavy dependencies (three.js, codemirror, a player) is caught
 * in CI instead of slowing every start. Raise it only for code that is needed to show the app.
 */
export const STARTUP_JS_BUDGET_BYTES = 2_300_000;

/**
 * How far below the budget a PR has to stay (ci/perf-budget.ts). PRs are checked one by one, so
 * several that fit alone can merge at the same time: this is their room, and licht still builds.
 */
const PR_MARGIN_BYTES = 50_000;

export const PR_STARTUP_JS_BUDGET_BYTES = STARTUP_JS_BUDGET_BYTES - PR_MARGIN_BYTES;

/**
 * Whether a PR's startup JS is too big. Once licht itself is over the PR budget, only PRs that add
 * to it are: the others, and the fix, can still merge.
 */
export function isOverPrStartupBudget(bytes: { base: number; head: number }): boolean {
  return bytes.head > PR_STARTUP_JS_BUDGET_BYTES && bytes.head > bytes.base;
}

/** Set to "off" to build and measure a commit that is over a startup budget, see ci/perf-budget.ts. */
export const STARTUP_BUDGET_ENV = "DIGITALIS_STARTUP_BUDGET";
