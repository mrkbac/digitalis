// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { RenderableArrow } from "./RenderableArrow";
import { RenderableCube } from "./RenderableCube";
import { RenderableCylinder } from "./RenderableCylinder";
import { RenderableInstancedList } from "./RenderableInstancedList";
import { RenderableLineList } from "./RenderableLineList";
import { RenderableLineStrip } from "./RenderableLineStrip";
import { RenderableMarker, getMarkerId } from "./RenderableMarker";
import { RenderableMeshResource } from "./RenderableMeshResource";
import { RenderablePoints } from "./RenderablePoints";
import { RenderableSphere } from "./RenderableSphere";
import { RenderableTextViewFacing } from "./RenderableTextViewFacing";
import { RenderableTriangleList } from "./RenderableTriangleList";
import type { Renderer } from "../../Renderer";
import { MarkerType, Marker } from "../../ros";

const CONSTRUCTORS = {
  [MarkerType.ARROW]: RenderableArrow,
  [MarkerType.CUBE]: RenderableCube,
  [MarkerType.SPHERE]: RenderableSphere,
  [MarkerType.CYLINDER]: RenderableCylinder,
  [MarkerType.LINE_STRIP]: RenderableLineStrip,
  [MarkerType.LINE_LIST]: RenderableLineList,
  [MarkerType.CUBE_LIST]: RenderableInstancedList,
  [MarkerType.SPHERE_LIST]: RenderableInstancedList,
  [MarkerType.POINTS]: RenderablePoints,
  [MarkerType.TEXT_VIEW_FACING]: RenderableTextViewFacing,
  [MarkerType.MESH_RESOURCE]: RenderableMeshResource,
  [MarkerType.TRIANGLE_LIST]: RenderableTriangleList,
};

/** Unused renderables of one type, with the index of the last one released under each name */
class FreeList {
  #items: RenderableMarker[] = [];
  #indexByName = new Map<string, number>();

  public add(renderable: RenderableMarker): void {
    this.#indexByName.set(renderable.name, this.#items.length);
    this.#items.push(renderable);
  }

  /** Takes the one last used under `name`, else any */
  public take(name: string): RenderableMarker | undefined {
    const index = this.#indexByName.get(name) ?? this.#items.length - 1;
    const taken = this.#items[index];
    const last = this.#items.pop();
    if (!taken || !last) {
      return undefined;
    }
    if (this.#indexByName.get(taken.name) === index) {
      this.#indexByName.delete(taken.name);
    }
    if (last !== taken) {
      // Fill the hole
      if (this.#indexByName.get(last.name) === this.#items.length) {
        this.#indexByName.set(last.name, index);
      }
      this.#items[index] = last;
    }
    return taken;
  }

  public dispose(): void {
    for (const renderable of this.#items) {
      renderable.dispose();
    }
  }
}

/**
 * An object pool for RenderableMarker subclass objects. A marker that is deleted and added again
 * gets its object back if it is still unused, so that it stays selected.
 */
export class MarkerPool {
  #renderablesByType = new Map<MarkerType, FreeList>();

  public constructor(private renderer: Renderer) {}

  public acquire<T extends MarkerType>(
    type: T,
    topic: string,
    marker: Marker,
    receiveTime: bigint | undefined,
  ): RenderableMarker {
    const name = getMarkerId(topic, marker.ns, marker.id);
    const renderable = this.#renderablesByType.get(type)?.take(name);
    if (renderable) {
      renderable.userData.settingsPath = ["topics", topic];
      renderable.userData.settings = { visible: true, frameLocked: marker.frame_locked };
      renderable.userData.topic = topic;
      renderable.name = name;
      renderable.update(marker, receiveTime);
      return renderable;
    }
    return new CONSTRUCTORS[type](topic, marker, receiveTime, this.renderer);
  }

  public release(renderable: RenderableMarker): void {
    const type = renderable.userData.marker.type;
    let renderables = this.#renderablesByType.get(type);
    if (!renderables) {
      renderables = new FreeList();
      this.#renderablesByType.set(type, renderables);
    }
    renderables.add(renderable);
  }

  public dispose(): void {
    for (const renderables of this.#renderablesByType.values()) {
      renderables.dispose();
    }
    this.#renderablesByType.clear();
  }
}
