/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";
import { useContext } from "react";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { useShownPanelStore } from "@digitalis/suite-base/components/shownPanelStore";
import {
  EVENTS_STEP_ID,
  TimelineInteractionStateContext,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";

import { useStepTopic } from "./useStepTopic";

function setup(capabilities: string[] = [PLAYER_CAPABILITIES.liveHistory]) {
  const { result } = renderHook(
    () => ({
      step: useStepTopic(),
      setSubscriptions: useMessagePipeline((ctx) => ctx.setSubscriptions),
      store: useContext(TimelineInteractionStateContext)!.getState(),
    }),
    {
      wrapper: ({ children }) => (
        <MockCurrentLayoutProvider>
          <TimelineInteractionStateProvider>
            <MockMessagePipelineProvider
              capabilities={capabilities}
              topics={[
                { name: "/camera", schemaName: "foxglove.CompressedImage" },
                { name: "/radar", schemaName: "foxglove.CompressedImage" },
              ]}
            >
              {children}
            </MockMessagePipelineProvider>
          </TimelineInteractionStateProvider>
        </MockCurrentLayoutProvider>
      ),
    },
  );
  act(() => {
    result.current.store.setPanelStepTopic("Image!a", "/camera");
    result.current.store.setPanelStepTopic("Image!b", "/radar");
    result.current.store.setPanelStepTopic("Image!c", "/not_in_this_recording");
  });
  return result;
}

describe("useStepTopic", () => {
  afterEach(() => {
    act(() => {
      useShownPanelStore.setState({ shownPanelId: undefined });
    });
  });

  it("follows the focused panel, and steps by time without one or for a panel without a topic", () => {
    const result = setup();
    expect(result.current.step.topic).toBeUndefined();
    for (const [panelId, topic] of [
      ["Image!a", "/camera"],
      ["Image!b", "/radar"],
      ["3D!a", undefined],
      ["Image!c", undefined],
    ] as const) {
      act(() => {
        result.current.store.setFocusedPanel(panelId);
      });
      expect(result.current.step).toEqual({ topic, isPinned: false });
    }
  });

  it("keeps a pinned topic, unless there are no messages of it", () => {
    const result = setup();
    act(() => {
      result.current.store.setFocusedPanel("Image!a");
      result.current.store.setPinnedStep({ topic: "/radar" });
      result.current.setSubscriptions("Image!a", [{ topic: "/camera" }]);
    });
    // The live history only grows for topics that a panel shows
    expect(result.current.step).toEqual({ topic: "/camera", isPinned: false });
    act(() => {
      result.current.setSubscriptions("Image!b", [{ topic: "/radar" }]);
    });
    expect(result.current.step).toEqual({ topic: "/radar", isPinned: true });
    act(() => {
      result.current.store.setPinnedStep({ topic: "/not_in_this_recording" });
    });
    expect(result.current.step).toEqual({ topic: "/camera", isPinned: false });
  });

  it("steps by a panel's own moments before its topic, and keeps a pinned panel's", () => {
    const result = setup();
    const moments = { kind: "changes" as const, label: "/robot.mode", find: async () => undefined };
    act(() => {
      result.current.store.setPanelStepMoments("Image!a", moments);
      result.current.store.setFocusedPanel("Image!a");
    });
    expect(result.current.step).toEqual({ moments, momentsPanelId: "Image!a", isPinned: false });
    act(() => {
      result.current.store.setPinnedStep({ panelId: "Image!a" });
      result.current.store.setFocusedPanel("Image!b");
    });
    expect(result.current.step).toEqual({ moments, momentsPanelId: "Image!a", isPinned: true });
    // Its tab is hidden
    act(() => {
      result.current.store.setPanelStepMoments("Image!a", undefined);
    });
    expect(result.current.step).toEqual({ topic: "/radar", isPinned: false });
    act(() => {
      result.current.store.setPanelStepMoments("Image!b", moments);
      result.current.store.setPinnedStep({ topic: "/camera" });
      result.current.setSubscriptions("Image!b", [{ topic: "/radar" }]);
    });
    act(() => {
      result.current.setSubscriptions("3D!a", [{ topic: "/camera" }]);
    });
    expect(result.current.step).toEqual({ topic: "/camera", isPinned: true });
  });

  it("steps by events after a click on one, until a panel is clicked", () => {
    const result = setup();
    const moments = { kind: "events" as const, label: undefined, find: async () => undefined };
    act(() => {
      result.current.store.setFocusedPanel("Image!a");
      result.current.store.setPanelStepMoments(EVENTS_STEP_ID, moments);
    });
    expect(result.current.step.topic).toBe("/camera");
    act(() => {
      result.current.store.focusEvents();
    });
    expect(result.current.step).toEqual({
      moments,
      momentsPanelId: EVENTS_STEP_ID,
      isPinned: false,
    });
    act(() => {
      result.current.store.setFocusedPanel("Image!a");
    });
    expect(result.current.step.topic).toBe("/camera");

    // Another recording without events
    act(() => {
      result.current.store.focusEvents();
      result.current.store.setPanelStepMoments(EVENTS_STEP_ID, undefined);
    });
    expect(result.current.step.topic).toBe("/camera");
  });

  it("follows the one panel a phone shows without a tap", () => {
    const result = setup();
    act(() => {
      useShownPanelStore.setState({ shownPanelId: "Image!b" });
    });
    expect(result.current.step.topic).toBe("/radar");
  });

  it("steps by time while a live server controls the playback", () => {
    const result = setup([PLAYER_CAPABILITIES.playbackControl]);
    act(() => {
      result.current.store.setFocusedPanel("Image!a");
      result.current.store.setPanelStepMoments("Image!a", {
        kind: "changes",
        label: "",
        find: async () => undefined,
      });
    });
    expect(result.current.step).toEqual({ isPinned: false });
  });
});
