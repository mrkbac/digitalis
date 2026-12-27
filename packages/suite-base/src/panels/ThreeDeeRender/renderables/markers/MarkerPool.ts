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

/** First-in-first-out queue made of two stacks: shifting from a long array would copy it */
type Queue = { incoming: RenderableMarker[]; outgoing: RenderableMarker[] };

/**
 * An object pool for RenderableMarker subclass objects. Hands them out in the order they were
 * released, so a topic that deletes and re-adds the same markers gets the same object for each,
 * which keeps a selected marker selected.
 */
export class MarkerPool {
  #renderablesByType = new Map<MarkerType, Queue>();

  public constructor(private renderer: Renderer) {}

  public acquire<T extends MarkerType>(
    type: T,
    topic: string,
    marker: Marker,
    receiveTime: bigint | undefined,
  ): RenderableMarker {
    const queue = this.#renderablesByType.get(type);
    if (queue) {
      if (queue.outgoing.length === 0) {
        queue.outgoing = queue.incoming.reverse();
        queue.incoming = [];
      }
      const renderable = queue.outgoing.pop();
      if (renderable) {
        renderable.userData.settingsPath = ["topics", topic];
        renderable.userData.settings = { visible: true, frameLocked: marker.frame_locked };
        renderable.userData.topic = topic;
        renderable.name = getMarkerId(topic, marker.ns, marker.id);
        renderable.update(marker, receiveTime);
        return renderable;
      }
    }
    const renderable = new CONSTRUCTORS[type](topic, marker, receiveTime, this.renderer);
    return renderable;
  }

  public release(renderable: RenderableMarker): void {
    const type = renderable.userData.marker.type;
    const queue = this.#renderablesByType.get(type);
    if (!queue) {
      this.#renderablesByType.set(type, { incoming: [renderable], outgoing: [] });
    } else {
      queue.incoming.push(renderable);
    }
  }

  public dispose(): void {
    for (const { incoming, outgoing } of this.#renderablesByType.values()) {
      for (const renderable of [...incoming, ...outgoing]) {
        renderable.dispose();
      }
    }
    this.#renderablesByType.clear();
  }
}
