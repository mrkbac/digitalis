/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { StepByMenu } from "./StepByMenu";

const selectPinned = (store: TimelineInteractionStateStore) => store.pinnedStep;

function Menu({ topic }: { topic?: string }) {
  const pinned = useTimelineInteractionState(selectPinned);
  return (
    <StepByMenu source={{ topic, ...pinned, isPinned: pinned != undefined }} disabled={false} />
  );
}

const wrapper = ({ children }: React.PropsWithChildren) => (
  <ThemeProvider isDark>
    <AppConfigurationContext.Provider value={makeMockAppConfiguration()}>
      <TimelineInteractionStateProvider>{children}</TimelineInteractionStateProvider>
    </AppConfigurationContext.Provider>
  </ThemeProvider>
);
const renderMenu = (props: { topic?: string }) => render(<Menu {...props} />, { wrapper });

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

  it("names the changes of a panel and pins that panel", async () => {
    function ChangesMenu({ label }: { label?: string }) {
      const pinned = useTimelineInteractionState(selectPinned);
      const source = {
        moments: { kind: "changes" as const, label, find: async () => undefined },
        momentsPanelId: "a",
      };
      return (
        <>
          <StepByMenu source={{ ...source, isPinned: pinned != undefined }} disabled={false} />
          <output>{JSON.stringify(pinned)}</output>
        </>
      );
    }
    const { rerender } = render(<ChangesMenu label="/robot.mode" />, { wrapper });
    expect(screen.getByTestId("step-by-button").textContent).toBe("/robot.mode");
    rerender(<ChangesMenu />);
    expect(screen.getByTestId("step-by-button").textContent).toBe("State changes");

    fireEvent.click(screen.getByTestId("step-by-button"));
    fireEvent.click((await screen.findAllByRole("menuitem"))[1]!);
    expect(screen.getByRole("status", { hidden: true }).textContent).toBe('{"panelId":"a"}');
  });

  it("pins and unpins from the command palette", () => {
    renderMenu({ topic: "/camera" });
    const run = (title: string) => {
      const command = contributedCommands().find(({ id }) => id === "playback.step-by")!;
      expect(command.title).toBe(title);
      act(() => {
        command.run!();
      });
    };
    run("Always step by /camera");
    expect(screen.getByTestId("step-by-button").title).toContain("pinned");
    run("Step by the panel you click");
    expect(screen.getByTestId("step-by-button").title).not.toContain("pinned");
  });

  it("names the events", async () => {
    const moments = { kind: "events" as const, label: undefined, find: async () => undefined };
    render(
      <StepByMenu
        source={{ moments, momentsPanelId: "events", isPinned: false }}
        disabled={false}
      />,
      { wrapper },
    );
    expect(screen.getByTestId("step-by-button").textContent).toBe("Events");
    fireEvent.click(screen.getByTestId("step-by-button"));
    expect((await screen.findAllByRole("menuitem"))[1]!.textContent).toBe(
      "EventsKeep the events, whichever panel you click",
    );
  });

  it("names the step time without a topic", () => {
    renderMenu({});
    expect(screen.getByTestId("step-by-button").textContent).toBe("100 ms");
  });
});
