// SPDX-License-Identifier: MPL-2.0

import type { Immutable, SettingsTree } from "@digitalis/suite";

/**
 * The `nodes` of settings that show a value the panel hasn't answered with yet. It may still refuse
 * or change the value.
 */
const unanswered = new WeakSet<object>();

export function markUnanswered(nodes: SettingsTree["nodes"]): void {
  unanswered.add(nodes);
}

export function hasUnanswered(tree: Immutable<Pick<SettingsTree, "nodes">>): boolean {
  return unanswered.has(tree.nodes);
}
