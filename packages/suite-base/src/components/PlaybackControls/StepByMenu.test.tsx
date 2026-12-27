/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { StepByMenu } from "./StepByMenu";

const selectPinned = (store: TimelineInteractionStateStore) => store.pinnedStepTopic;

function Menu({ topic, compact = false }: { topic?: string; compact?: boolean }) {
  const pinned = useTimelineInteractionState(selectPinned);
  return (
    <StepByMenu
      topic={pinned ?? topic}
      isPinned={pinned != undefined}
      compact={compact}
      disabled={false}
    />
  );
}

const renderMenu = (props: { topic?: string; compact?: boolean }) =>
  render(<Menu {...props} />, {
    wrapper: ({ children }) => (
      <ThemeProvider isDark>
        <AppConfigurationContext.Provider value={makeMockAppConfiguration()}>
          <TimelineInteractionStateProvider>{children}</TimelineInteractionStateProvider>
        </AppConfigurationContext.Provider>
      </ThemeProvider>
    ),
  });

describe("StepByMenu", () => {
  it("pins the topic and goes back to following the clicked panel", async () => {
    const { rerender } = renderMenu({ topic: "/camera" });
    fireEvent.click(screen.getByTestId("step-by-button"));
    fireEvent.click((await screen.findAllByRole("menuitem"))[1]!);
    rerender(<Menu topic="/radar" />);
    expect(screen.getByTestId("step-by-button").textContent).toBe("/camera");

    fireEvent.click(screen.getByTestId("step-by-button"));
    fireEvent.click((await screen.findAllByRole("menuitem"))[0]!);
    expect(screen.getByTestId("step-by-button").textContent).toBe("/radar");
  });

  it("names the step time without a topic, but not on a phone", () => {
    const { rerender } = renderMenu({});
    expect(screen.getByTestId("step-by-button").textContent).toBe("100 ms");
    rerender(<Menu compact />);
    expect(screen.queryByTestId("step-by-button")).toBeNull();
  });
});
