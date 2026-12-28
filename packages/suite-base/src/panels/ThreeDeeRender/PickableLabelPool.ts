// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { type Label, type LabelNodeMaterial, LabelPool } from "@foxglove/three-text/webgpu";
import {
  Discard,
  Fn,
  attribute,
  length,
  max,
  uniform,
  uv,
  varying,
  varyingProperty,
  vec2,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { pickObjectId, pickOutput } from "./Picker";

/** Corner radius of a label's background, as a share of its height */
const CORNER_RADIUS = 0.2;

/**
 * Cuts the corners off a label's background. A label is one box per character, so each fragment
 * has to know where in the whole label it is: `size` is the label's size and `corner` its lower
 * left corner, both in the units of the character boxes.
 */
export function roundLabelCorners(
  material: LabelNodeMaterial,
  { size, corner }: { size: THREE.Node<"vec2">; corner: THREE.Node<"vec2"> },
): void {
  const color = material.fragmentNode as THREE.Node<"vec4">;
  const position = attribute<"vec2">("instanceBoxPosition", "vec2").add(
    uv().mul(attribute<"vec2">("instanceBoxSize", "vec2")),
  );
  const halfSize = varying(size.mul(0.5));
  const fromCenter = varying(position.sub(corner).sub(size.mul(0.5)));
  material.fragmentNode = Fn(() => {
    const radius = halfSize.y.mul(2 * CORNER_RADIUS);
    const outside = max(fromCenter.abs().sub(halfSize).add(radius), vec2(0));
    Discard(length(outside).greaterThan(radius));
    return vec4(color);
  })();
}

/**
 * LabelPool whose labels work with WebGPURenderer and the Picker:
 * - Labels keep their own picking material (it has the label's vertex transform), but write the
 *   Picker's output with the object only, not the character instance, and the depth the label is
 *   drawn at (the material's `vViewZ`), not the untransformed quad's.
 * - A label's mesh is an InstancedMesh with a 1-matrix `instanceMatrix` but one instance per
 *   character. WebGPURenderer binds `instanceMatrix` for every InstancedMesh, so a text longer than
 *   one character fails validation. Its geometry is an InstancedBufferGeometry that already carries
 *   the instance count, so the mesh draws correctly as a plain mesh.
 */
export class PickableLabelPool extends LabelPool {
  protected override createLabel(): Label {
    const label = super.createLabel();
    // Works around the library's InstancedMesh; drop once three-text draws a plain Mesh
    Object.assign(label.mesh, { isInstancedMesh: false });
    const material = label.material as LabelNodeMaterial;
    const size = uniform(new THREE.Vector2());
    const setLabelSize = material.setLabelSize.bind(material);
    material.setLabelSize = (width, height) => {
      size.value.set(width, height);
      setLabelSize(width, height);
    };
    roundLabelCorners(material, { size, corner: vec2(0) });
    const picking = label.pickingMaterial as LabelNodeMaterial;
    picking.fragmentNode = null;
    picking.outputNode = pickOutput(
      pickObjectId,
      undefined,
      varyingProperty("float", "vViewZ").negate(),
    );
    return label;
  }
}
