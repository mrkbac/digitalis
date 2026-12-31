/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import EventEmitter from "eventemitter3";
import * as THREE from "three";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import type { PickedRenderable } from "../Picker";
import { Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { RendererContext } from "../RendererContext";
import { PlacementRecording, recordLookup, recordPlacement } from "../placement";
import { makePose, Pose, Transform, TransformTree } from "../transforms";
import { updatePose } from "../updatePose";
import { PlacementDetails } from "./PlacementDetails";

const MS = 1_000_000n;

class Box extends Renderable {
  public part: Pose | "origin" | "gone" | undefined;
  public override partPose(): Pose | "origin" | "gone" | undefined {
    return this.part;
  }
}

type SetupOptions = {
  srcFrameId?: string;
  messageTime?: bigint;
  hasPart?: boolean;
  instanceIndex?: number;
};

function setup({
  srcFrameId = "lidar",
  messageTime = 1040n * MS,
  hasPart = false,
  instanceIndex,
}: SetupOptions = {}) {
  const tree = new TransformTree();
  const at = (x: number) => new Transform([x, 0, 0], [0, 0, 0, 1]);
  tree.addTransform("lidar", "base_link", 0n, at(2));
  tree.addTransform("base_link", "map", 1000n * MS, at(10));
  tree.addTransform("base_link", "map", 1100n * MS, at(20));

  let recording: PlacementRecording | undefined;
  const events = new EventEmitter();
  const renderer = Object.assign(events, {
    currentTime: 1100n * MS,
    transformTree: tree,
    inspectPlacement: vi.fn((...objects: THREE.Object3D[]) => {
      recording?.stop();
      recording = objects.length > 0 ? recordPlacement(...objects) : undefined;
    }),
    getSelectedRenderable: () => undefined,
    isStaticSample: (frameId: string) => frameId === "lidar",
  }) as unknown as Renderer;
  const box = new Box("box", renderer, {
    pose: makePose(),
    receiveTime: 0n,
    messageTime,
    frameId: srcFrameId,
    settingsPath: [],
    settings: { visible: true },
  });
  new THREE.Scene().add(box);
  // Like a robot model: only its part is placed
  const part = new THREE.Mesh();
  box.add(part);

  const drawFrame = () => {
    act(() => {
      const { currentTime } = renderer;
      recording?.clear();
      if (hasPart) {
        recordLookup(
          part,
          { ...makePose(), position: { x: 0, y: 7, z: 0 } },
          "base_link",
          "map",
          srcFrameId,
          currentTime,
          currentTime,
        );
      } else if (box.userData.settings.visible) {
        const srcTime = messageTime > 0n ? messageTime : currentTime;
        updatePose(box, tree, "base_link", "map", srcFrameId, currentTime, srcTime);
      }
      renderer.emit("endFrame", currentTime, renderer);
    });
  };
  const withSelection = (selection: Partial<PickedRenderable>) => (
    <ThemeProvider isDark={false}>
      <RendererContext.Provider value={renderer}>
        <PlacementDetails
          selection={{ renderable: box, object: part, name: "box", ...selection }}
          timezone="UTC"
        />
      </RendererContext.Provider>
    </ThemeProvider>
  );
  const view = render(withSelection({ instanceIndex }));
  const select = (selection: Partial<PickedRenderable>) => {
    view.rerender(withSelection(selection));
  };
  return { select, box, drawFrame, part, renderer, view };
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

  it("shows the placement of the part that was hit", () => {
    const { drawFrame, part } = setup({ hasPart: true });
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("Drawn in base_linkxyz2.0007.000");
    part.removeFromParent();
    drawFrame();
    expect(
      screen.getByText("This object is gone or was replaced. If you see it, select it again."),
    ).toBeInTheDocument();
  });

  it("doesn't take a pooled object that now shows another marker for the selected one", () => {
    const { box, drawFrame } = setup();
    drawFrame();
    box.name = "other";
    drawFrame();
    expect(
      screen.getByText("This object is gone or was replaced. If you see it, select it again."),
    ).toBeInTheDocument();
  });

  it("keeps the numbers while the selection moves to a new renderable, e.g. on a seek", () => {
    const { box, drawFrame, renderer } = setup();
    drawFrame();
    box.removeFromParent();
    Object.assign(renderer, {
      getSelectedRenderable: () => ({ renderable: new THREE.Group(), name: "box" }),
    });
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("Drawn in base_link");
  });

  it("says when a visible object isn't placed with transforms, like image annotations", () => {
    const { renderer } = setup();
    act(() => {
      renderer.emit("endFrame", renderer.currentTime, renderer);
    });
    expect(screen.getByText("This isn't placed with transforms.")).toBeInTheDocument();
  });

  it("keeps showing an object whose meshes were replaced", () => {
    const { box, drawFrame, part } = setup();
    part.removeFromParent();
    drawFrame();
    // Its model is still loading
    expect(screen.getByText("Not drawn at this time.")).toBeInTheDocument();
    box.add(new THREE.Mesh());
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("Drawn in base_linkxyz-4.000");
  });

  it("highlights what a step changed, but nothing during playback", () => {
    const { drawFrame, renderer } = setup();
    renderer.transformTree.addTransform(
      "base_link",
      "map",
      1200n * MS,
      new Transform([20.5, 0, 0], [0, 0, 0, 1]),
    );
    let now = 10_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const moveTo = (time: bigint, restedMs: number) => {
      now += restedMs;
      renderer.currentTime = time * MS;
      drawFrame();
    };
    drawFrame();
    expect(screen.queryByTestId("placement-step")).toBeNull();

    // The car moved on by 0.5 m, the object stayed where it was in the map
    // A step forward may be played in several frames
    moveTo(1150n, 1000);
    moveTo(1200n, 16);
    const step = screen.getByTestId("placement-step");
    expect(step).toHaveTextContent(
      "Compared with 100 ms earlier: moved 0.500 m, turned 0.00° Still the same message.",
    );
    const links = screen.getAllByRole("button", { name: "Samples of base_link in map" });
    expect(links[0]).toHaveTextContent("no new sample");
    expect(links[1]).toHaveTextContent("moved 0.500 m");
    // Another frame at the same time, e.g. for a camera move, keeps the comparison
    drawFrame();
    expect(step).toHaveTextContent("100 ms earlier");

    moveTo(1100n, 1000);
    expect(screen.getByTestId("placement-step")).toHaveTextContent("100 ms later: moved 0.500 m");

    moveTo(1150n, 1000);
    moveTo(1900n, 200);
    expect(screen.getByTestId("placement-step")).toHaveTextContent("800 ms earlier");
    // Playback goes on
    for (let ms = 1950n; ms < 2950n; ms += 200n) {
      moveTo(ms, 200);
    }
    expect(screen.queryByTestId("placement-step")).toBeNull();
    clock.mockRestore();
  });

  describe("after a step", () => {
    const step = (renderer: Renderer, drawFrame: () => void, ms: bigint) => {
      const now = performance.now();
      const clock = vi.spyOn(performance, "now").mockReturnValue(now + 1000);
      renderer.currentTime += ms * MS;
      drawFrame();
      clock.mockRestore();
    };

    it("doesn't compare a point with the origin shown when it is gone", () => {
      const { box, drawFrame, renderer } = setup({ instanceIndex: 3 });
      Object.assign(box, { pickableInstances: true });
      box.part = { ...makePose(), position: { x: 30, y: 0, z: 0 } };
      drawFrame();
      box.part = "gone";
      step(renderer, drawFrame, 10n);
      expect(screen.getByTestId("placement-step")).toHaveTextContent(
        "10 ms earlier: only the transforms are compared.",
      );
    });

    it("compares a cell of a grid, which is the same place in every message", () => {
      const { box, drawFrame, renderer } = setup({ instanceIndex: 3 });
      Object.assign(box, { pickableInstances: true, hasFixedInstances: true });
      box.part = { ...makePose(), position: { x: 30, y: 0, z: 0 } };
      drawFrame();
      box.part = { ...makePose(), position: { x: 32, y: 0, z: 0 } };
      step(renderer, drawFrame, 10n);
      expect(screen.getByTestId("placement-step")).toHaveTextContent("moved 2.000 m");
    });

    it("doesn't compare a part with the one selected before", () => {
      const { box, drawFrame, renderer, select } = setup({ hasPart: true });
      drawFrame();
      step(renderer, drawFrame, 10n);
      expect(screen.getByTestId("placement-step")).toBeInTheDocument();
      select({ object: box.add(new THREE.Mesh()).children.at(-1)! });
      drawFrame();
      expect(screen.queryByTestId("placement-step")).toBeNull();
    });

    it("doesn't call transforms new that the lookup before didn't get to", () => {
      const { drawFrame, renderer } = setup({ srcFrameId: "camera", messageTime: -1n });
      renderer.transformTree.getOrCreateFrame("camera");
      drawFrame();
      expect(screen.getByRole("status")).toHaveTextContent("Can't be placed");
      renderer.transformTree.addTransform("camera", "map", 0n, Transform.Identity());
      step(renderer, drawFrame, 10n);
      expect(screen.getByTestId("placement-step")).toHaveTextContent(
        "it couldn't be placed before",
      );
      expect(
        screen.getByRole("button", { name: "Samples of base_link in map" }),
      ).not.toHaveTextContent("new");
    });

    it("doesn't call transforms new that weren't needed before", () => {
      const { drawFrame, renderer } = setup({
        srcFrameId: "base_link",
        messageTime: 1100n * MS,
      });
      drawFrame();
      step(renderer, drawFrame, 10n);
      for (const link of screen.getAllByRole("button", { name: "Samples of base_link in map" })) {
        expect(link).not.toHaveTextContent("new");
      }
    });

    it("says that the object could be placed before", () => {
      const { drawFrame, renderer } = setup({ messageTime: -1n });
      drawFrame();
      renderer.transformTree.clear();
      renderer.transformTree.getOrCreateFrame("lidar");
      renderer.transformTree.addTransform("base_link", "map", 0n, Transform.Identity());
      step(renderer, drawFrame, 10n);
      expect(screen.getByTestId("placement-step")).toHaveTextContent("it could be placed then.");
    });

    it("compares nothing when it is back at the same time", () => {
      const { drawFrame, renderer } = setup();
      drawFrame();
      step(renderer, drawFrame, 10n);
      renderer.currentTime -= 10n * MS;
      drawFrame();
      expect(screen.queryByTestId("placement-step")).toBeNull();
    });
  });

  it("shows no message age for objects without a message", () => {
    const { drawFrame } = setup({ messageTime: -1n });
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("at the playback time.");
    expect(screen.queryByText(/Its message is/)).not.toBeInTheDocument();
  });

  it("says when the selected point is gone", () => {
    const { box, drawFrame } = setup();
    box.part = "gone";
    drawFrame();
    expect(screen.getByText(/The selected part isn't drawn in this message/)).toBeInTheDocument();
  });

  it("doesn't show an object as drawn while its only part is hidden, like a label", () => {
    const { drawFrame, part } = setup();
    const outline = new THREE.LineSegments();
    outline.visible = false;
    part.add(outline);
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("Drawn in base_link");
    part.visible = false;
    drawFrame();
    expect(screen.getByText("Not drawn at this time.")).toBeInTheDocument();
  });

  it("shows an adjustment's angles in the same convention as the poses", () => {
    const { drawFrame, renderer } = setup();
    renderer.transformTree.frame("base_link")!.offsetEulerDegrees = [30, 0, 40];
    drawFrame();
    fireEvent.click(screen.getAllByRole("button", { name: "Samples of base_link in map" })[0]!);
    // Rx(30) * Rz(40) as roll, pitch, yaw about fixed axes
    expect(screen.getByTestId("placement")).toHaveTextContent("23.86°-18.75°36.01°");
  });

  it("doesn't show an object as drawn once it is hidden while paused", () => {
    const { box, drawFrame } = setup();
    drawFrame();
    box.userData.settings.visible = false;
    box.visible = false;
    drawFrame();
    expect(screen.getByText("Not drawn at this time.")).toBeInTheDocument();
  });

  it("shows short ages with enough digits", () => {
    const { drawFrame, renderer } = setup({ messageTime: 1099_600_000n });
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("400 µs before playback");
    renderer.currentTime = 1_103_600_000n;
    drawFrame();
    expect(screen.getByTestId("placement")).toHaveTextContent("4.0 ms before playback");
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
    expect(
      screen.getByText("This object is gone or was replaced. If you see it, select it again."),
    ).toBeInTheDocument();

    view.unmount();
    expect(box.userData).not.toHaveProperty("placement");
    expect(renderer.listenerCount("endFrame")).toBe(0);
  });
});
