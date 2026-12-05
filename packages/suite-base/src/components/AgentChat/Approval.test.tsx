/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import type { Mock } from "vitest";

import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";

import { useApprovedTools } from "./Approval";
import { ALWAYS_ALLOW_SETTING } from "./settingKeys";
import { AgentTool, ToolOutput } from "./tools";

vi.mock("@lichtblick/suite-base/hooks/useAppConfigurationValue", () => ({
  useAppConfigurationValue: vi.fn(),
}));

/** App settings kept in a plain object, so a change re-renders like the real hook */
let config: Record<string, unknown> = {};
function useFakeConfig(key: string) {
  const [, rerender] = useState(0);
  return [
    config[key],
    async (value: unknown) => {
      config = { ...config, [key]: value };
      rerender((n) => n + 1);
    },
  ];
}

beforeEach(() => {
  config = {};
  (useAppConfigurationValue as Mock).mockImplementation(useFakeConfig);
});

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

  it("stops asking for a tool once always allowed, and asks again once revoked", async () => {
    const onApproved = vi.fn();
    const run = vi.fn(async () => "changed");
    const tool: AgentTool = {
      name: "change",
      description: "",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      confirm: () => ({ summary: "Change it", ask: true }),
      run,
    };
    const hook = renderHook(() => useApprovedTools([tool], onApproved));
    const runOnce = async () =>
      await hook.result.current.tools[0]!.run({}, new AbortController().signal);

    let first!: Promise<ToolOutput>;
    act(() => {
      first = runOnce();
    });
    expect(hook.result.current.pending?.tool).toBe("change");
    await act(async () => {
      hook.result.current.pending!.decide("always");
    });
    await expect(first).resolves.toBe("changed");
    expect(config[ALWAYS_ALLOW_SETTING]).toBe(JSON.stringify(["change"]));

    // No card: it runs at once, and Undo still gets its snapshot.
    await expect(runOnce()).resolves.toBe("changed");
    expect(hook.result.current.pending).toBeUndefined();
    expect(onApproved).toHaveBeenCalledTimes(2);

    // Revoked in the settings: the card is back.
    config = {};
    hook.rerender();
    act(() => {
      void runOnce();
    });
    expect(hook.result.current.pending).toBeDefined();
  });

  it("declines an always allowed tool when the chat is already stopped", async () => {
    config[ALWAYS_ALLOW_SETTING] = JSON.stringify(["change"]);
    const { hook, run } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(hook.result.current.tools[0]!.run({}, controller.signal)).resolves.toContain(
      "declined",
    );
    expect(run).not.toHaveBeenCalled();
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
