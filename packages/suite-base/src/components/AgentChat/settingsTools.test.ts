// SPDX-License-Identifier: MPL-2.0

import type { SettingsTree } from "@digitalis/suite";
import { markUnanswered } from "@digitalis/suite-base/providers/helpers/extensionSandbox/unansweredSettings";

import { settledTree } from "./settingsTools";

const treeWith = (value: number): SettingsTree => ({
  actionHandler: () => {},
  nodes: { general: { fields: { size: { label: "Size", input: "number", value } } } },
});

describe("settledTree", () => {
  it("waits for the panel's answer, not for the value shown until then", async () => {
    vi.useFakeTimers();
    const [before, entered, answered] = [treeWith(1), treeWith(5), treeWith(1)];
    markUnanswered(entered.nodes);
    let tree = before;
    const settled = settledTree(() => tree, before);

    tree = entered;
    await vi.advanceTimersByTimeAsync(500);
    tree = answered;
    await vi.advanceTimersByTimeAsync(100);

    expect(await settled).toBe(answered);
    vi.useRealTimers();
  });
});
