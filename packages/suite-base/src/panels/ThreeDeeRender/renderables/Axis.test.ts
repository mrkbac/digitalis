// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { shapeArrow } from "./Axis";

vi.mock("three/webgpu", async () => {
  const { mockThreeWebGPU } = await import("../testing/fakeWebGPURenderer");
  return await mockThreeWebGPU();
});

it("shapeArrow makes an arrow of the given length whose head is wider than its shaft", () => {
  const shaft = new THREE.Object3D();
  const head = new THREE.Object3D();
  shapeArrow(shaft, head, 2);
  expect(shaft.scale.x).toBeCloseTo(head.position.x);
  expect(head.position.x + head.scale.x).toBeCloseTo(2);
  expect(head.scale.y).toBeGreaterThan(shaft.scale.y);
});
