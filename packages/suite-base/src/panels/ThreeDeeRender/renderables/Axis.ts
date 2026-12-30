// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as THREE from "three";

import type { Renderer } from "../Renderer";
import { GEOMETRY_SEGMENTS } from "../constants";
import { AXIS_LENGTH } from "../settings";

/** Proportions of an arrow, relative to its length */
const SHAFT_DIAMETER = 0.1;
const HEAD_LENGTH = 0.23;
const HEAD_DIAMETER = 0.25;

/** Scales the shaft and head geometries to an arrow along x */
export function shapeArrow(shaft: THREE.Object3D, head: THREE.Object3D, length: number): void {
  const headLength = HEAD_LENGTH * length;
  shaft.scale.set(length - headLength, SHAFT_DIAMETER * length, SHAFT_DIAMETER * length);
  head.scale.set(headLength, HEAD_DIAMETER * length, HEAD_DIAMETER * length);
  head.position.x = length - headLength;
}

const RED_COLOR = new THREE.Color(0xf0484f);
const GREEN_COLOR = new THREE.Color(0x55c43a);
const BLUE_COLOR = new THREE.Color(0x3d8bff);

/** Colors of the x, y and z axes */
export const AXIS_COLORS = [RED_COLOR, GREEN_COLOR, BLUE_COLOR] as const;

const PI_2 = Math.PI / 2;

const tempAxis = new THREE.Object3D();
const tempShaft = new THREE.Object3D();
const tempHead = new THREE.Object3D();
tempAxis.add(tempShaft, tempHead);
const AXIS_ROTATIONS = [
  [0, 0, 0],
  [0, 0, PI_2],
  [0, -PI_2, 0],
] as const;

export class Axis extends THREE.Object3D {
  readonly #renderer: Renderer;
  #shaftMesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  #headMesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

  public constructor(name: string, renderer: Renderer) {
    super();
    this.name = name;
    this.#renderer = renderer;

    // Create three arrow shafts
    const { shaft: shaftGeometry, head: headGeometry } = arrowGeometries(this.#renderer);
    this.#shaftMesh = new THREE.InstancedMesh(shaftGeometry, createArrowMaterial(), 3);
    this.#shaftMesh.frustumCulled = false;
    this.#shaftMesh.castShadow = true;
    this.#shaftMesh.receiveShadow = true;

    // Create three arrow heads
    this.#headMesh = new THREE.InstancedMesh(headGeometry, createArrowMaterial(), 3);
    this.#headMesh.frustumCulled = false;
    this.#headMesh.castShadow = true;
    this.#headMesh.receiveShadow = true;

    for (const [i, color] of AXIS_COLORS.entries()) {
      this.#shaftMesh.setColorAt(i, color);
      this.#headMesh.setColorAt(i, color);
    }
    this.#updateInstances();

    this.add(this.#shaftMesh);
    this.add(this.#headMesh);
  }

  public setOpacity(opacity: number): void {
    for (const { material } of [this.#shaftMesh, this.#headMesh]) {
      const isTransparent = opacity < 1;
      if (material.transparent !== isTransparent) {
        material.transparent = isTransparent;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
    }
  }

  public override dispose(): void {
    this.#shaftMesh.material.dispose();
    this.#shaftMesh.dispose();
    this.#headMesh.material.dispose();
    this.#headMesh.dispose();
  }

  #updateInstances(): void {
    shapeArrow(tempShaft, tempHead, AXIS_LENGTH);
    for (const [i, [x, y, z]] of AXIS_ROTATIONS.entries()) {
      tempAxis.rotation.set(x, y, z);
      tempAxis.updateMatrixWorld();
      this.#shaftMesh.setMatrixAt(i, tempShaft.matrixWorld);
      this.#headMesh.setMatrixAt(i, tempHead.matrixWorld);
    }
  }
}

/** A shaft and a head along x, 1 long and wide, see shapeArrow() */
export function arrowGeometries(renderer: Renderer): {
  shaft: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
} {
  return {
    shaft: renderer.sharedGeometry.getGeometry("Axis-shaft", createShaftGeometry),
    head: renderer.sharedGeometry.getGeometry("Axis-head", createHeadGeometry),
  };
}

function createShaftGeometry(): THREE.CylinderGeometry {
  const shaftGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, GEOMETRY_SEGMENTS, 1, false);
  shaftGeometry.rotateZ(-PI_2);
  shaftGeometry.translate(0.5, 0, 0);
  shaftGeometry.computeBoundingSphere();
  return shaftGeometry;
}

function createHeadGeometry(): THREE.ConeGeometry {
  const headGeometry = new THREE.ConeGeometry(0.5, 1, GEOMETRY_SEGMENTS, 1, false);
  headGeometry.rotateZ(-PI_2);
  headGeometry.translate(0.5, 0, 0);
  headGeometry.computeBoundingSphere();
  return headGeometry;
}

export function createArrowMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ metalness: 0, roughness: 1, dithering: true });
}
