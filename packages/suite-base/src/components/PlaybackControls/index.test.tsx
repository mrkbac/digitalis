/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { useTrimStore } from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { Dialog } from "@digitalis/suite-base/ui";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import PlaybackControls from "./index";

const mocks = vi.hoisted(() => ({
  topic: undefined as string | undefined,
  stepByMessage: vi.fn(),
}));
vi.mock(
  "@digitalis/suite-base/components/PlaybackControls/useStepTopic",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useStepTopic: () => ({ topic: mocks.topic, isPinned: false }),
  }),
);
vi.mock("./Scrubber", () => ({ default: () => undefined }));
vi.mock("@digitalis/suite-base/components/PlaybackControls/useMessageStep", () => ({
  useMessageStep: () => mocks.stepByMessage,
}));

function setup(topic: string | undefined) {
  mocks.topic = topic;
  mocks.stepByMessage.mockClear();
  const seek = vi.fn();
  render(
    <ThemeProvider isDark>
      <AppConfigurationContext.Provider value={makeMockAppConfiguration()}>
        <WorkspaceContextProvider>
          <MockCurrentLayoutProvider>
            <TimelineInteractionStateProvider>
              <EventsProvider>
                <MockMessagePipelineProvider
                  startTime={{ sec: 0, nsec: 0 }}
                  currentTime={{ sec: 5, nsec: 0 }}
                  endTime={{ sec: 10, nsec: 0 }}
                >
                  <PlaybackControls
                    isPlaying={false}
                    getTimeInfo={() => ({
                      startTime: { sec: 0, nsec: 0 },
                      currentTime: { sec: 5, nsec: 0 },
                      endTime: { sec: 10, nsec: 0 },
                    })}
                    play={() => {}}
                    pause={() => {}}
                    seek={seek}
                  />
                </MockMessagePipelineProvider>
              </EventsProvider>
            </TimelineInteractionStateProvider>
          </MockCurrentLayoutProvider>
        </WorkspaceContextProvider>
      </AppConfigurationContext.Provider>
    </ThemeProvider>,
  );
  return seek;
}

describe("PlaybackControls stepping", () => {
  it("steps by message with the buttons and arrow keys, and by time with Shift or Alt", () => {
    const seek = setup("/camera");
    fireEvent.click(screen.getByTestId("seek-forward-button"));
    fireEvent.click(screen.getByTestId("seek-backward-button"));
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(mocks.stepByMessage.mock.calls.map(([topic, direction]) => [topic, direction])).toEqual([
      ["/camera", "forward"],
      ["/camera", "backward"],
      ["/camera", "forward"],
    ]);
    expect(seek).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(document, { key: "ArrowLeft", altKey: true });
    expect(mocks.stepByMessage).toHaveBeenCalledTimes(3);
    expect(seek).toHaveBeenCalledTimes(2);
  });

  it("leaves the keys pressed in an open dialog alone", () => {
    const seek = setup(undefined);
    render(
      <Dialog open>
        <button>In the dialog</button>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByText("In the dialog"), { key: "ArrowRight" });
    expect(seek).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(seek).toHaveBeenCalledTimes(1);
  });

  it("steps by time without a topic", () => {
    const seek = setup(undefined);
    fireEvent.click(screen.getByTestId("seek-forward-button"));
    expect(seek).toHaveBeenCalledWith({ sec: 5, nsec: 100_000_000 });
    expect(mocks.stepByMessage).not.toHaveBeenCalled();
  });

  it("offers stepping and looping in the command palette", () => {
    const seek = setup(undefined);
    const command = (id: string) => contributedCommands().find((item) => item.id === id)!;

    command("playback.step-forward").run!();
    expect(seek).toHaveBeenLastCalledWith({ sec: 5, nsec: 100_000_000 });
    command("playback.step-backward").run!();
    expect(seek).toHaveBeenLastCalledWith({ sec: 4, nsec: 900_000_000 });

    expect(command("playback.loop").title).toBe("Turn on loop playback");
    act(() => {
      command("playback.loop").run!();
    });
    expect(command("playback.loop").title).toBe("Turn off loop playback");
  });

  it("offers the ends of a cut in the command palette while it is edited", () => {
    setup(undefined);
    const run = (id: string) => {
      act(() => {
        contributedCommands().find((item) => item.id === id)!.run!();
      });
    };
    expect(contributedCommands().map(({ id }) => id)).not.toContain("playback.trim-in");
    act(() => {
      useTrimStore.setState({ editing: true });
    });
    run("playback.trim-in");
    expect(useTrimStore.getState()).toMatchObject({ start: 5_000_000_000n, end: 10_000_000_000n });
    run("playback.trim-out");
    expect(useTrimStore.getState()).toMatchObject({ start: 5_000_000_000n, end: 5_000_000_000n });
    act(() => {
      useTrimStore.setState({ editing: false, start: undefined, end: undefined });
    });
  });
});
