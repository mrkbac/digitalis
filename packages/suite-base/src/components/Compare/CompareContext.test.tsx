/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";

import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { CompareSide } from "@digitalis/suite-base/players/types";

import { CompareProvider, useCompare } from "./CompareContext";

const side = (prefix: string) => ({ prefix, offsetSec: 0 }) as unknown as CompareSide;

function ActiveSide() {
  return <output>{useCompare()?.activeSide}</output>;
}

describe("CompareProvider", () => {
  it("shows the next recording from the command palette", () => {
    const compareSides = [side("/a"), side("/b")];
    render(
      <MockMessagePipelineProvider activeData={{ compareSides }}>
        <CompareProvider>
          <ActiveSide />
        </CompareProvider>
      </MockMessagePipelineProvider>,
    );
    expect(screen.getByRole("status").textContent).toBe("/a");
    act(() => {
      contributedCommands().find(({ id }) => id === "compare.next")!.run!();
    });
    expect(screen.getByRole("status").textContent).toBe("/b");
  });

  it("offers it only while comparing", () => {
    render(
      <MockMessagePipelineProvider>
        <CompareProvider>
          <ActiveSide />
        </CompareProvider>
      </MockMessagePipelineProvider>,
    );
    expect(contributedCommands()).toEqual([]);
  });
});
