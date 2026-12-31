/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { Renderer } from "../../Renderer";
import { Marker, MarkerType } from "../../ros";
import { RenderableMeshResource } from "./RenderableMeshResource";

const marker = {
  header: { frame_id: "", stamp: { sec: 0, nsec: 0 } },
  ns: "",
  id: 0,
  type: MarkerType.MESH_RESOURCE,
  action: 0,
  pose: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
  scale: { x: 1, y: 1, z: 1 },
  color: { r: 1, g: 1, b: 1, a: 1 },
  lifetime: { sec: 0, nsec: 0 },
  frame_locked: false,
  points: [],
  colors: [],
  text: "",
  mesh_resource: "package://robot/base.dae",
  mesh_use_embedded_materials: true,
} satisfies Marker;

it("turns a model it keeps, whose up axis setting changed while it was out of the scene", async () => {
  const applyUpAxes = vi.fn();
  const renderer = {
    config: { topics: {} },
    normalizeFrameId: (id: string) => id,
    settings: { errors: { add: vi.fn(), remove: vi.fn(), hasError: () => false } },
    modelCache: { load: async () => new THREE.Group(), applyUpAxes },
    queueAnimationFrame: vi.fn(),
  } as unknown as Renderer;
  const renderable = new RenderableMeshResource("/markers", marker, undefined, renderer);
  await vi.waitFor(() => {
    expect(renderable.children).toHaveLength(1);
  });

  renderable.update(marker, undefined);
  expect(applyUpAxes).toHaveBeenCalledWith(renderable.children[0]);
  renderable.dispose();
});
