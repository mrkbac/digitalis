// SPDX-License-Identifier: MPL-2.0

/** Whether this page load is a reload (browser reload, an update's reload) rather than a new start. */
export function isPageReload(): boolean {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return navigation?.type === "reload";
}
