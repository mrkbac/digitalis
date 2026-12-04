/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { useApprovedTools } from "./Approval";
import { AgentTool, ToolOutput } from "./tools";

function setup({ ask = true }: { ask?: boolean } = {}) {
  const run = vi.fn(async () => "changed");
  const tool: AgentTool = {
    name: "change",
    description: "",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    confirm: () => (ask ? { summary: "Change it", ask: true } : { summary: "Change it" }),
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
      pending!.decide("allow");
    });
    await expect(result).resolves.toContain("declined");
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the change once allowed", async () => {
    const { hook, run, start } = setup();
    const { result } = start(new AbortController().signal);
    await act(async () => {
      hook.result.current.pending!.decide("allow");
    });
    await expect(result).resolves.toBe("changed");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("asks again every time", async () => {
    const { hook, start } = setup();
    const first = start(new AbortController().signal);
    await act(async () => {
      hook.result.current.pending!.decide("allow");
    });
    await first.result;
    start(new AbortController().signal);
    expect(hook.result.current.pending).toBeDefined();
  });

  it("runs layout changes at once, which Undo can take back", async () => {
    const onApproved = vi.fn();
    const run = vi.fn(async () => "moved");
    const tool: AgentTool = {
      name: "move",
      description: "",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      confirm: () => ({ summary: "Move it" }),
      run,
    };
    const hook = renderHook(() => useApprovedTools([tool], onApproved));
    await expect(hook.result.current.tools[0]!.run({}, new AbortController().signal)).resolves.toBe(
      "moved",
    );
    expect(hook.result.current.pending).toBeUndefined();
    expect(onApproved).toHaveBeenCalledTimes(1);
  });
});
