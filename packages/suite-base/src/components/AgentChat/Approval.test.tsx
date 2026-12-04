/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { useApprovedTools } from "./Approval";
import { AgentTool, ToolOutput } from "./tools";

function setup({ everyTime = false } = {}) {
  const run = vi.fn(async () => "changed");
  const tool: AgentTool = {
    name: "change",
    description: "",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    confirm: () => ({ summary: "Change it", everyTime }),
    run,
  };
  const hook = renderHook(() => useApprovedTools([tool], () => {}));
  /** Start the change; the approval card shows once React renders. */
  const start = (signal: AbortSignal) => {
    let result!: Promise<ToolOutput>;
    act(() => {
      result = hook.result.current.tools[0]!.run({}, signal);
    });
    return { result };
  };
  return { hook, run, start };
}

describe("useApprovedTools", () => {
  it("declines at once when the chat is already stopped", async () => {
    const { hook, run } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(hook.result.current.tools[0]!.run({}, controller.signal)).resolves.toContain(
      "declined",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("changes nothing when Allow comes after Stop", async () => {
    const { hook, run, start } = setup();
    const controller = new AbortController();
    const { result } = start(controller.signal);
    const { pending } = hook.result.current;
    expect(pending).toBeDefined();
    await act(async () => {
      controller.abort();
      pending!.decide("once");
    });
    await expect(result).resolves.toContain("declined");
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the change once allowed", async () => {
    const { hook, run, start } = setup();
    const { result } = start(new AbortController().signal);
    await act(async () => {
      hook.result.current.pending!.decide("once");
    });
    await expect(result).resolves.toBe("changed");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("asks again for every-time changes, even after Allow in this chat", async () => {
    const { hook, start } = setup({ everyTime: true });
    const first = start(new AbortController().signal);
    await act(async () => {
      hook.result.current.pending!.decide("chat");
    });
    await first.result;
    start(new AbortController().signal);
    expect(hook.result.current.pending).toBeDefined();
  });
});
