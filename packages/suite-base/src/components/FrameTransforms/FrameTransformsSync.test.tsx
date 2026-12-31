/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, waitFor } from "@testing-library/react";

import { useMessageDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useMessageDataItem";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import PanelSetup, { Fixture } from "@digitalis/suite-base/test/PanelSetup";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { FrameTransformsSync } from "./FrameTransformsSync";
import { frameTransformsStore } from "./store";

let finishRead: (() => void) | undefined;
let isReadFailing = false;
const reads: string[] = [];
vi.mock("@digitalis/suite-base/components/PanelExtensionAdapter", () => ({
  useSubscribeMessageRange: () => subscribeRange,
}));

const transformEvent: MessageEvent = {
  topic: "/tf",
  schemaName: "tf2_msgs/TFMessage",
  receiveTime: { sec: 1, nsec: 0 },
  sizeInBytes: 0,
  message: {
    transforms: [
      {
        header: { frame_id: "map", stamp: { sec: 1, nsec: 0 } },
        child_frame_id: "odom",
        transform: {
          translation: { x: 100, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      },
    ],
  },
};

function subscribeRange(args: {
  topic: string;
  onNewRangeIterator: (batches: AsyncIterable<MessageEvent[]>) => Promise<void>;
}) {
  reads.push(args.topic);
  async function* batches() {
    await new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    yield [transformEvent];
    if (isReadFailing) {
      throw new Error("broken file");
    }
  }
  void args.onNewRangeIterator(batches());
  return () => {};
}

const datatypes: RosDatatypes = new Map([
  [
    "odometry",
    {
      definitions: [
        { name: "header", type: "header", isComplex: true },
        { name: "position", type: "point", isComplex: true },
      ],
    },
  ],
  [
    "header",
    {
      definitions: [
        { name: "frame_id", type: "string" },
        { name: "stamp", type: "time" },
      ],
    },
  ],
  ["point", { definitions: ["x", "y", "z"].map((name) => ({ name, type: "float64" })) }],
]);

const odometry: MessageEvent = {
  topic: "/odom",
  schemaName: "odometry",
  receiveTime: { sec: 1, nsec: 0 },
  sizeInBytes: 0,
  message: {
    header: { frame_id: "odom", stamp: { sec: 1, nsec: 0 } },
    position: { x: 1, y: 2, z: 3 },
  },
};

function Value({ path }: { path: string }) {
  const items = useMessageDataItem(path);
  return <output>{JSON.stringify(items[0]?.queriedData.map(({ value }) => value))}</output>;
}

const app = (path: string, fixture: Fixture) => (
  <PanelSetup
    fixture={{
      datatypes,
      topics: [
        { name: "/odom", schemaName: "odometry" },
        { name: "/tf", schemaName: "tf2_msgs/TFMessage" },
      ],
      ...fixture,
    }}
  >
    <FrameTransformsSync />
    <Value path={path} />
  </PanelSetup>
);

const text = () => document.querySelector("output")?.textContent;

describe("FrameTransformsSync", () => {
  beforeEach(() => {
    reads.length = 0;
    isReadFailing = false;
  });

  it("reads nothing while no path needs a frame", () => {
    render(app("/odom.position.x", { frame: { "/odom": [odometry] } }));
    expect(text()).toBe("[1]");
    expect(frameTransformsStore.getState().users).toBe(0);
    expect(reads).toEqual([]);
  });

  it("evaluates a paused recording's path again once its transforms are read", async () => {
    const fixture = {
      frame: { "/odom": [odometry] },
      capabilities: [PLAYER_CAPABILITIES.playbackControl],
    };
    const { unmount } = render(app('/odom.position.@in("map").x', fixture));
    await waitFor(() => {
      expect(reads).toEqual(["/tf"]);
    });
    expect(text()).toBe("");

    await act(async () => {
      finishRead?.();
    });
    await waitFor(() => {
      expect(text()).toBe("[101]");
    });
    expect(frameTransformsStore.getState().frames).toEqual(["map", "odom"]);

    unmount();
    expect(frameTransformsStore.getState()).toEqual({
      users: 0,
      transforms: undefined,
      frames: [],
    });
  });

  it("shows no value from a part of the transforms", async () => {
    isReadFailing = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      app('/odom.position.@in("map").x', {
        frame: { "/odom": [odometry] },
        capabilities: [PLAYER_CAPABILITIES.playbackControl],
      }),
    );
    await waitFor(() => {
      expect(reads).toEqual(["/tf"]);
    });
    await act(async () => {
      finishRead?.();
    });
    await waitFor(() => {
      expect(logged).toHaveBeenCalled();
    });
    expect(text()).toBe("");
    logged.mockRestore();
  });

  it("knows a live message's own frame without any transform", async () => {
    render(app('/odom.position.@in("odom").x', { topics: [], frame: { "/odom": [odometry] } }));
    await waitFor(() => {
      expect(frameTransformsStore.getState().transforms).toBeDefined();
    });
  });

  it("uses the transforms that a live source sends", async () => {
    render(
      app('/odom.position.@in("map").x', {
        frame: { "/odom": [odometry], "/tf": [transformEvent] },
      }),
    );
    await waitFor(() => {
      expect(text()).toBe("[101]");
    });
    expect(reads).toEqual([]);
  });
});
