/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import {
  LayoutData,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useAutomaticLayout } from "@digitalis/suite-base/hooks/useAutomaticLayout";
import { useOfferOverview } from "@digitalis/suite-base/hooks/useOfferOverview";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerPresence, Topic } from "@digitalis/suite-base/players/types";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { offer } from "@digitalis/suite-base/util/reopenFiles";

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", async (original) => ({
  ...(await original<object>()),
  useCurrentLayoutActions: vi.fn(),
  useCurrentLayoutSelector: vi.fn(),
}));
vi.mock("@digitalis/suite-base/util/reopenFiles", () => ({ offer: vi.fn() }));
vi.mock("@digitalis/suite-base/components/LayoutTemplates", () => ({
  useShowOverview: () => showOverview,
}));

const showOverview = vi.fn();
const showAutomaticLayout = vi.fn();
const CAMERA: Topic = { name: "/camera", schemaName: "sensor_msgs/msg/CompressedImage" };
const POINTS: Topic = { name: "/points", schemaName: "sensor_msgs/msg/PointCloud2" };

let layout: LayoutState;
let pipeline: Omit<React.ComponentProps<typeof MockMessagePipelineProvider>, "children">;

function render<T>(hook: () => T) {
  return renderHook(hook, {
    wrapper: ({ children }) => (
      <MockMessagePipelineProvider {...pipeline}>{children}</MockMessagePipelineProvider>
    ),
  });
}

const shownPanels = () =>
  showAutomaticLayout.mock.calls.map(([data]) =>
    Object.keys((data as LayoutData).configById).join(" "),
  );

beforeEach(() => {
  vi.useFakeTimers();
  layout = { selectedLayout: { id: "id" as never, data: undefined, isAutomatic: true } };
  pipeline = {
    playerId: "one",
    presence: PlayerPresence.PRESENT,
    capabilities: [PLAYER_CAPABILITIES.playbackControl],
    currentTime: { sec: 1, nsec: 0 },
    topics: [CAMERA],
  };
  vi.mocked(useCurrentLayoutActions).mockReturnValue({
    showAutomaticLayout,
    getCurrentLayoutState: () => layout,
  } as never);
  vi.mocked(useCurrentLayoutSelector).mockImplementation((selector) => selector(layout));
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useAutomaticLayout", () => {
  it("fits the layout to each recording once, before panels show", () => {
    pipeline = { ...pipeline, presence: PlayerPresence.INITIALIZING, topics: [] };
    const { result, rerender } = render(useAutomaticLayout);
    expect(result.current).toBe(true);

    pipeline = { ...pipeline, presence: PlayerPresence.PRESENT, topics: [CAMERA] };
    rerender();
    expect(result.current).toBe(false);
    expect(shownPanels()).toEqual(["Image!auto1"]);

    pipeline = { ...pipeline, topics: [CAMERA, POINTS] };
    rerender();
    expect(showAutomaticLayout).toHaveBeenCalledTimes(1);

    pipeline = { ...pipeline, playerId: "two", topics: [POINTS] };
    rerender();
    expect(shownPanels()).toEqual(["Image!auto1", "3D!auto1"]);
  });

  it("takes in the topics a live connection announces in its first moments", () => {
    pipeline = { ...pipeline, capabilities: [] };
    const { rerender } = render(useAutomaticLayout);
    pipeline = { ...pipeline, topics: [CAMERA, POINTS] };
    rerender();
    expect(shownPanels()).toEqual(["Image!auto1", "3D!auto1 Image!auto1"]);

    vi.advanceTimersByTime(5000);
    pipeline = { ...pipeline, topics: [POINTS] };
    rerender();
    expect(showAutomaticLayout).toHaveBeenCalledTimes(2);
  });

  it("replaces a layout of nothing but logs when something better comes later", () => {
    const log: Topic = { name: "/rosout", schemaName: "rcl_interfaces/msg/Log" };
    pipeline = { ...pipeline, capabilities: [], topics: [log] };
    const { rerender } = render(useAutomaticLayout);
    vi.advanceTimersByTime(60_000);
    pipeline = { ...pipeline, topics: [log, CAMERA] };
    rerender();
    expect(shownPanels()).toEqual(["RosOut!auto1", "Image!auto1 RosOut!auto1"]);
  });

  it("fits again after a revert to the built-in panels", () => {
    const { rerender } = render(useAutomaticLayout);
    layout = { selectedLayout: { ...layout.selectedLayout!, data: defaultLayout } };
    rerender();
    expect(showAutomaticLayout).toHaveBeenCalledTimes(2);
  });

  it("keeps the panels when edits are undone over the next recording", () => {
    const { rerender } = render(useAutomaticLayout);
    layout.selectedLayout!.isAutomatic = false;
    pipeline = { ...pipeline, playerId: "two", topics: [POINTS] };
    rerender();
    layout.selectedLayout!.isAutomatic = true;
    rerender();
    expect(shownPanels()).toEqual(["Image!auto1"]);
  });

  it("neither changes nor holds back a layout someone made", () => {
    layout.selectedLayout!.isAutomatic = false;
    const { result } = render(useAutomaticLayout);
    expect(result.current).toBe(false);
    expect(showAutomaticLayout).not.toHaveBeenCalled();
  });

  it("holds nothing back without a data source or without topics", () => {
    pipeline = { ...pipeline, topics: [] };
    expect(render(useAutomaticLayout).result.current).toBe(false);
    pipeline = { ...pipeline, presence: PlayerPresence.NOT_PRESENT };
    expect(render(useAutomaticLayout).result.current).toBe(false);
  });
});

describe("useOfferOverview", () => {
  const own = (configById: LayoutData["configById"]) => {
    layout.selectedLayout!.isAutomatic = false;
    layout.selectedLayout!.data = {
      configById,
      layout: { panels: Object.keys(configById) },
      globalVariables: {},
      userNodes: {},
      playbackConfig: { speed: 1 },
    };
  };
  const open = () => {
    const { unmount } = render(useOfferOverview);
    vi.advanceTimersByTime(10_000);
    unmount();
  };

  it("offers an overview when an own layout shows nothing from the recording", () => {
    own({ "Image!a": { imageMode: { imageTopic: "/other" } } });
    open();
    expect(offer).toHaveBeenCalledTimes(1);

    const [, , accept] = vi.mocked(offer).mock.calls[0]!;
    accept();
    expect(showOverview.mock.calls[0]![0].topics).toEqual(["/camera"]);
  });

  it("doesn't offer an overview that would show nothing either", () => {
    own({ "Image!a": {} });
    pipeline.topics = [{ name: "/tf", schemaName: "tf2_msgs/msg/TFMessage" }];
    open();
    expect(offer).not.toHaveBeenCalled();
  });

  it("offers once for each layout, also when switching back to it", () => {
    own({ "Image!a": {} });
    const { rerender } = render(useOfferOverview);
    for (const id of ["id", "other", "id", "other"]) {
      layout = { selectedLayout: { ...layout.selectedLayout!, id: id as never } };
      rerender();
      vi.advanceTimersByTime(10_000);
    }
    expect(offer).toHaveBeenCalledTimes(2);
  });

  it("doesn't offer again when a connection comes back with another player id", () => {
    own({ "Image!a": {} });
    const urlState = { sourceId: "foxglove-websocket", parameters: { url: "ws://robot:8765" } };
    pipeline = { ...pipeline, capabilities: [], urlState };
    const { rerender } = render(useOfferOverview);
    vi.advanceTimersByTime(10_000);
    pipeline = { ...pipeline, presence: PlayerPresence.RECONNECTING };
    rerender();
    pipeline = { ...pipeline, presence: PlayerPresence.PRESENT, playerId: "two" };
    rerender();
    vi.advanceTimersByTime(10_000);
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("waits for the topics of a live connection", () => {
    own({ "Image!a": {} });
    pipeline = { ...pipeline, capabilities: [], topics: [] };
    const { rerender } = render(useOfferOverview);
    vi.advanceTimersByTime(10_000);
    pipeline = { ...pipeline, topics: [CAMERA] };
    rerender();
    vi.advanceTimersByTime(10_000);
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("waits for a layout that loads slowly", () => {
    own({ "Image!a": {} });
    layout = { selectedLayout: { ...layout.selectedLayout!, data: undefined, loading: true } };
    const { rerender } = render(useOfferOverview);
    vi.advanceTimersByTime(10_000);
    own({ "Image!a": {} });
    layout = { selectedLayout: { ...layout.selectedLayout!, loading: false } };
    rerender();
    vi.advanceTimersByTime(10_000);
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when the layout shows something, is empty, or is automatic", () => {
    own({ "Image!a": { imageMode: { imageTopic: "/camera" } } });
    open();
    own({});
    layout.selectedLayout!.data!.layout = undefined;
    open();
    own({ "Image!a": {} });
    layout.selectedLayout!.isAutomatic = true;
    open();
    expect(offer).not.toHaveBeenCalled();
  });
});
