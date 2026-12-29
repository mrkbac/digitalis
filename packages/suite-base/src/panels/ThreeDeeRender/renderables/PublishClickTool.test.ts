/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import EventEmitter from "eventemitter3";
import * as THREE from "three/webgpu";

import type { Renderer } from "../Renderer";
import { PublishClickTool, PublishClickType } from "./PublishClickTool";

vi.mock(
  "three/webgpu",
  async () => await (await import("../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);
vi.mock("./markers/RenderableArrow", async () => ({
  RenderableArrow: class extends (await import("three/webgpu")).Object3D {
    public shaftMesh = { userData: {} };
    public headMesh = { userData: {} };
    public update() {}
  },
}));
vi.mock("./markers/RenderableSphere", async () => ({
  RenderableSphere: class extends (await import("three/webgpu")).Object3D {
    public mesh = { userData: {} };
  },
}));

function startTool(type: PublishClickType) {
  const input = new EventEmitter();
  const tool = new PublishClickTool({
    input,
    settings: { setNodesForKey: vi.fn() },
    queueAnimationFrame: vi.fn(),
  } as unknown as Renderer);
  const onSubmit = vi.fn();
  tool.addEventListener("foxglove.publish-submit", onSubmit);
  tool.setPublishClickType(type);
  tool.start();
  const click = (x: number, y: number) => {
    input.emit("click", new THREE.Vector2(), new THREE.Vector3(x, y, 0));
  };
  return { tool, onSubmit, click };
}

describe("PublishClickTool", () => {
  it("publishes a point with one click, then stops", () => {
    const { tool, onSubmit, click } = startTool("point");

    click(1, 2);
    click(3, 4);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.lastCall![0]).toMatchObject({
      publishClickType: "point",
      point: { x: 1, y: 2, z: 0 },
    });
    expect(tool.state).toBe("idle");
  });

  it.each(["pose", "pose_estimate"] as const)(
    "publishes a %s at the first click, turned towards the second",
    (type) => {
      const { tool, onSubmit, click } = startTool(type);

      click(1, 2);
      expect(onSubmit).not.toHaveBeenCalled();
      click(1, 5);

      // From +x to +y: a quarter turn around z
      expect(onSubmit.mock.lastCall![0]).toMatchObject({
        publishClickType: type,
        pose: {
          position: { x: 1, y: 2, z: 0 },
          orientation: {
            x: 0,
            y: 0,
            z: expect.closeTo(Math.SQRT1_2),
            w: expect.closeTo(Math.SQRT1_2),
          },
        },
      });
      expect(tool.state).toBe("idle");
    },
  );
});
