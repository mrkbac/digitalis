// SPDX-License-Identifier: MPL-2.0

import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";

import { addWatch, clearWatches } from "./watch";
import { createWatchTools } from "./watchTools";

describe("cancel_watch", () => {
  it("cancels a watch once, then says why there is none", async () => {
    const watch = addWatch({ path: "/a.x", repeat: true, cooldownS: 30, instruction: "say it" });
    const cancel = createWatchTools(
      () => ({}) as MessagePipelineContext,
      () => false,
    ).find((tool) => tool.name === "cancel_watch")!;
    const run = async () => await cancel.run({ id: watch.id }, new AbortController().signal);
    expect(await run()).toBe(`Watch #${watch.id} cancelled.`);
    expect(await run()).toContain("already ended, or the user cancelled it");
    clearWatches();
  });
});
