/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { PanelContextType } from "@digitalis/suite-base/components/types";
import { PanelConfig } from "@digitalis/suite-base/types/panels";

import {
  ListedTopicName,
  panelIdsByTopic,
  useNoteRangeTopics,
  usePanelTopicsStore,
  useSetSubscriptions,
} from "./panelTopics";

const setSubscriptions = vi.hoisted(() => vi.fn());
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (ctx: object) => unknown) => selector({ setSubscriptions }),
}));

const inPanel = (id: string) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <PanelContext.Provider value={{ id } as PanelContextType<PanelConfig>}>
        {children}
      </PanelContext.Provider>
    );
  };
const readTopics = () => {
  const topics = panelIdsByTopic(usePanelTopicsStore.getState().readers);
  return Object.fromEntries([...topics].map(([topic, ids]) => [topic, [...ids]]));
};

describe("useNoteRangeTopics", () => {
  it("notes the topics until the panel is gone, without subscribing", () => {
    // Given
    setSubscriptions.mockClear();
    const { rerender, unmount } = renderHook(
      ({ topics }) => {
        useNoteRangeTopics(topics);
      },
      { wrapper: inPanel("Log!a"), initialProps: { topics: ["/rosout"] } },
    );
    expect(readTopics()).toEqual({ "/rosout": ["Log!a"] });

    // When / Then
    rerender({ topics: ["/log"] });
    expect(readTopics()).toEqual({ "/log": ["Log!a"] });
    unmount();
    expect(readTopics()).toEqual({});
    expect(setSubscriptions).not.toHaveBeenCalled();
  });
});

describe("useSetSubscriptions", () => {
  it("notes the topics that each panel reads, until it stops", () => {
    // Given
    const plot = renderHook(() => useSetSubscriptions(), { wrapper: inPanel("Plot!a") });
    const scene = renderHook(() => useSetSubscriptions(), { wrapper: inPanel("3D!b") });

    // When
    act(() => {
      plot.result.current("1", [{ topic: "/odom" }, { topic: "/odom" }]);
      plot.result.current("2", [{ topic: "/odom" }]);
      scene.result.current("3", [{ topic: "/odom" }, { topic: "/map" }]);
    });

    // Then
    expect(readTopics()).toEqual({ "/odom": ["Plot!a", "3D!b"], "/map": ["3D!b"] });
    expect(setSubscriptions).toHaveBeenLastCalledWith("3", [{ topic: "/odom" }, { topic: "/map" }]);

    // When
    act(() => {
      plot.result.current("1", []);
      scene.result.current("3", []);
    });

    // Then
    expect(readTopics()).toEqual({ "/odom": ["Plot!a"] });
    act(() => {
      plot.result.current("2", []);
    });
  });

  it("names the topics as the list does while recordings are compared", () => {
    // Given
    const Panel = inPanel("Plot!a@compare-copy");
    const { result } = renderHook(() => useSetSubscriptions(), {
      wrapper: ({ children }) => (
        <ListedTopicName.Provider value={(topic) => `/b${topic}`}>
          <Panel>{children}</Panel>
        </ListedTopicName.Provider>
      ),
    });

    // When
    act(() => {
      result.current("1", [{ topic: "/odom" }]);
    });

    // Then
    expect(readTopics()).toEqual({ "/b/odom": ["Plot!a"] });
    expect(setSubscriptions).toHaveBeenLastCalledWith("1", [{ topic: "/odom" }]);
    act(() => {
      result.current("1", []);
    });
  });

  it("leaves out a peek", () => {
    // Given
    const Panel = inPanel("RawMessages!peek!one-off");
    const { result } = renderHook(() => useSetSubscriptions(), {
      wrapper: ({ children }) => (
        <OneOffPanelContext.Provider value={{ pin: vi.fn(), close: vi.fn(), isPeek: true }}>
          <Panel>{children}</Panel>
        </OneOffPanelContext.Provider>
      ),
    });

    // When
    act(() => {
      result.current("1", [{ topic: "/odom" }]);
    });

    // Then
    expect(readTopics()).toEqual({});
    expect(setSubscriptions).toHaveBeenLastCalledWith("1", [{ topic: "/odom" }]);
  });

  it("leaves out what is not in a panel", () => {
    // Given
    const { result } = renderHook(() => useSetSubscriptions());

    // When
    act(() => {
      result.current("1", [{ topic: "/odom" }]);
    });

    // Then
    expect(readTopics()).toEqual({});
  });
});
