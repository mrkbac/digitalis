// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { type Label, type LabelNodeMaterial, LabelPool } from "@foxglove/three-text/webgpu";
import {
  Discard,
  Fn,
  all,
  attribute,
  dFdx,
  dFdy,
  length,
  max,
  mix,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  select,
  texture,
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
 * Where a letter ends in the atlas, whose values fall by 1 over a quarter of the font size. The outline
 * is at 0.75; a bit further out keeps strokes strong at the size of names.
 */
const LETTER_EDGE = 0.71;

/** What the screen shows for a label's color, see DARK_LABEL_BACKGROUND */
function shownColor(color: THREE.Node<"vec4">): THREE.Node<"vec4"> {
  return vec4(sRGBTransferOETF(sRGBTransferOETF(color.rgb)) as THREE.Node<"vec3">, color.a);
}

/**
 * Draws a label's letters with even edges and rounds the corners of its background. The library
 * measures a letter's edge by how much neighboring pixels differ. That is nothing in the middle of a
 * thin stroke, which then breaks up. The size of a pixel in the atlas is the same everywhere.
 *
 * A label is one box per character, so each fragment has to know where in the whole label it is:
 * `size` is the label's size and `corner` its lower left corner, both in the units of the boxes.
 */
export function refineLabelMaterial(
  material: LabelNodeMaterial,
  pool: LabelPool,
  { size, corner }: { size: THREE.Node<"vec2">; corner: THREE.Node<"vec2"> },
): void {
  const textColor = uniform(new THREE.Vector4(0, 0, 0, 1));
  const backgroundColor = uniform(new THREE.Vector4(1, 1, 1, 1));
  const setColor = material.setColor.bind(material);
  material.setColor = (r, g, b, a) => {
    textColor.value.set(r, g, b, a);
    setColor(r, g, b, a);
  };
  const setBackgroundColor = material.setBackgroundColor.bind(material);
  material.setBackgroundColor = (r, g, b, a) => {
    backgroundColor.value.set(r, g, b, a);
    setBackgroundColor(r, g, b, a);
  };

  const { width, height } = pool.fontManager.atlasData;
  const boxPosition = attribute<"vec2">("instanceBoxPosition", "vec2");
  const charSize = attribute<"vec2">("instanceCharSize", "vec2");
  const inBox = uv().mul(attribute<"vec2">("instanceBoxSize", "vec2"));
  const inLetter = inBox.sub(attribute<"vec2">("instanceCharPosition", "vec2").sub(boxPosition));
  const letterPosition = varying(inLetter);
  const letterSize = varying(charSize);
  const atlasPosition = varying(attribute<"vec2">("instanceUv", "vec2").add(inLetter));
  const halfSize = varying(size.mul(0.5));
  const fromCenter = varying(boxPosition.add(inBox).sub(corner).sub(size.mul(0.5)));
  const fontSize = pool.fontManager.options.fontSize!;
  const falloff = Math.ceil(fontSize / 4);
  const border = Math.ceil(fontSize / 16);
  const maxWidth = 2 * (border - (0.75 - LETTER_EDGE) * falloff);

  material.fragmentNode = Fn(() => {
    const radius = halfSize.y.mul(2 * CORNER_RADIUS);
    const outside = max(fromCenter.abs().sub(halfSize).add(radius), vec2(0));
    // Measured outside of the select() below, which becomes a branch. In there, graphics cards return
    // garbage where only some of the neighboring pixels take the same way: at the border of a letter.
    const distance = texture(pool.atlasTexture, atlasPosition.div(vec2(width, height))).a.toVar();
    // Not wider than the empty border around a letter, or small labels show the border as a box
    const pixelSize = max(length(dFdx(atlasPosition)), length(dFdy(atlasPosition)))
      .min(maxWidth)
      .toVar();
    Discard(length(outside).greaterThan(radius));
    const isInLetter = all(letterPosition.greaterThanEqual(vec2(0))).and(
      all(letterPosition.lessThanEqual(letterSize)),
    );
    const coverage = distance.sub(LETTER_EDGE).mul(falloff).div(pixelSize).add(0.5).clamp(0, 1);
    // Mixed as shown, or dark letters look thin and light ones fat
    const color = mix(
      shownColor(backgroundColor),
      shownColor(textColor),
      select(isInLetter, coverage, 0),
    );
    return vec4(sRGBTransferEOTF(color.rgb) as THREE.Node<"vec3">, color.a);
  })();
}

/**
 * The library gives wide letters more room than narrow ones, to fit the empty border around each. In
 * a monospace font that spaces the letters unevenly, so give all of them the same.
 */
function evenLetterSpacing(fontManager: LabelPool["fontManager"]): void {
  const { charInfo } = fontManager.atlasData;
  // The empty border left of the letter. A space has no width of its own.
  const border = charInfo[" "]!.width / 2;
  // Only once: the space gets this advance too
  const advance = charInfo[" "]!.xAdvance + border;
  const layout = fontManager.layout.bind(fontManager);
  fontManager.layout = (text) => {
    for (const char of text) {
      const info = charInfo[char];
      // Letters of twice the width, such as Chinese ones, keep theirs
      if (info && info.xAdvance <= advance + border) {
        info.xAdvance = advance;
      }
    }
    return layout(text);
  };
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
  public constructor(options: ConstructorParameters<typeof LabelPool>[0]) {
    super(options);
    evenLetterSpacing(this.fontManager);
  }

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
    refineLabelMaterial(material, this, { size, corner: vec2(0) });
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
