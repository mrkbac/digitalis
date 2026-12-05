/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { act, render, screen } from "@testing-library/react";

import { ToolStep } from "./ChatHistory";
import { useAgentStatus } from "./agentStatus";

const call = {
  id: "c1",
  type: "function" as const,
  function: { name: "search_recordings", arguments: '{"paths":["/odom.speed"]}' },
};

describe("ToolStep", () => {
  afterEach(() => {
    useAgentStatus.setState({ toolProgress: undefined });
  });

  it("shows how far a running search is, and nothing once it's done", () => {
    useAgentStatus.setState({
      toolProgress: { tool: "search_recordings", fraction: 0.25, text: "a.mcap · 1 of 4 files" },
    });
    const { rerender } = render(<ToolStep call={call} result={undefined} />);
    expect(screen.getByRole("progressbar", { name: "a.mcap · 1 of 4 files" })).toHaveAttribute(
      "aria-valuenow",
      "25",
    );
    expect(screen.getByText("25% · a.mcap · 1 of 4 files")).toBeInTheDocument();

    rerender(<ToolStep call={call} result="done" />);
    expect(screen.queryByText(/1 of 4 files/)).not.toBeInTheDocument();
  });

  it("ignores progress of another tool", () => {
    act(() => {
      useAgentStatus.setState({
        toolProgress: { tool: "check_recording", fraction: 0.5, text: "x" },
      });
    });
    render(<ToolStep call={call} result={undefined} />);
    expect(screen.queryByText(/50%/)).not.toBeInTheDocument();
  });
});
