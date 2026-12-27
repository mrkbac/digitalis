/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";

import { act, fireEvent, render, screen } from "@testing-library/react";
import EventEmitter from "eventemitter3";
import * as THREE from "three";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { PlacementDetails } from "./PlacementDetails";
import { Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { RendererContext } from "../RendererContext";
import { recordPlacement } from "../placement";
import { makePose, Pose, Transform, TransformTree } from "../transforms";
import { updatePose } from "../updatePose";

const MS = 1_000_000n;

class Box extends Renderable {
  public part: Pose | "several" | undefined;
  public override partPose(): Pose | "several" | undefined {
    return this.part;
  }
}

function setup({ srcFrameId = "lidar" } = {}) {
  const tree = new TransformTree();
  const at = (x: number) => new Transform([x, 0, 0], [0, 0, 0, 1]);
  tree.addTransform("lidar", "base_link", 0n, at(2));
  tree.addTransform("base_link", "map", 1000n * MS, at(10));
  tree.addTransform("base_link", "map", 1100n * MS, at(20));

  let stop: (() => void) | undefined;
  const events = new EventEmitter();
  const renderer = Object.assign(events, {
    currentTime: 1100n * MS,
    transformTree: tree,
    inspectPlacement: vi.fn((object: THREE.Object3D | undefined) => {
      stop?.();
      stop = object && recordPlacement(object);
    }),
    isStaticTransformFrame: (frameId: string) => frameId === "lidar",
  }) as unknown as Renderer;
  const box = new Box("box", renderer, {
    pose: makePose(),
    receiveTime: 0n,
    messageTime: 1040n * MS,
    frameId: srcFrameId,
    settingsPath: [],
    settings: { visible: true },
  });
  new THREE.Scene().add(box);

  const drawFrame = () => {
    act(() => {
      const { currentTime } = renderer;
      const { messageTime } = box.userData;
      updatePose(box, tree, "base_link", "map", srcFrameId, currentTime, messageTime);
      renderer.emit("endFrame", currentTime, renderer);
    });
  };
  const view = render(
    <ThemeProvider isDark={false}>
      <RendererContext.Provider value={renderer}>
        <PlacementDetails selection={{ renderable: box }} timezone="UTC" />
      </RendererContext.Provider>
    </ThemeProvider>,
  );
  return { box, drawFrame, renderer, view };
}

describe("<PlacementDetails />", () => {
  it("shows where the object is drawn and the samples behind each transform", () => {
    const { box, drawFrame } = setup();
    drawFrame();

    // At 1040 ms the car was at 14 m, now it is at 20 m: 14 + 2 - 20
    expect(box.position.x).toBeCloseTo(-4);
    const placement = screen.getByTestId("placement");
    expect(placement).toHaveTextContent("Drawn in base_linkxyz-4.000");
    expect(placement).toHaveTextContent("60 ms before playback");
    expect(placement).toHaveTextContent("Static");
    expect(placement).toHaveTextContent("−40 ms+60 ms");
    expect(placement).toHaveTextContent("Exact sample");

    fireEvent.click(screen.getAllByRole("button", { name: "Samples of base_link in map" })[0]!);
    expect(placement).toHaveTextContent("Sample before 1.000000000xyz10.000");
    expect(placement).toHaveTextContent("Sample after 1.100000000xyz20.000");
  });

  it("adds the selected part's own pose", () => {
    const { box, drawFrame } = setup();
    box.part = { ...makePose(), position: { x: 0, y: 3, z: 0 } };
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("Drawn in base_linkxyz-4.0003.000");
  });

  it("warns about a transform held for long", () => {
    const { drawFrame, renderer } = setup();
    renderer.currentTime = 1700n * MS;
    drawFrame();
    expect(screen.getByText("Last sample, 600 ms old")).toBeInTheDocument();
  });

  it("explains why an object can't be placed", () => {
    const { drawFrame } = setup({ srcFrameId: "camera" });
    drawFrame();
    expect(screen.getByRole("status")).toHaveTextContent("no transform mentions frame <camera>");
  });

  it("says when the object is gone, and stops recording when closed", () => {
    const { box, drawFrame, renderer, view } = setup();
    drawFrame();
    box.removeFromParent();
    act(() => {
      renderer.emit("endFrame", renderer.currentTime, renderer);
    });
    expect(screen.getByText("Not drawn at this time.")).toBeInTheDocument();

    view.unmount();
    expect(box.userData).not.toHaveProperty("placement");
    expect(renderer.listenerCount("endFrame")).toBe(0);
  });
});
