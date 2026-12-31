// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as THREE from "three";

import type { RosValue } from "@digitalis/suite-base/players/types";

import type { Renderer } from "./Renderer";
import type { BaseSettings } from "./settings";
import type { Pose } from "./transforms";

/** What every Renderable carries; children of a topic's renderable need no more */
export type ChildUserData = {
  /** Local position and orientation of the Renderable */
  pose: Pose;
  /** Topic that the Renderable belongs to, if applicable*/
  topic?: string;
  /** See {@link BaseUserData}; for the scans of a topic, which can have different ones */
  messageTime?: bigint;
};

/** What a picked pixel shows, see {@link Renderable.pickedPart} */
export type PickedPart = { renderable: Renderable; instanceIndex: number | undefined };

export type BaseUserData = ChildUserData & {
  /** Timestamp when the associated `MessageEvent` was received */
  receiveTime: bigint;
  /** Timestamp extracted from a field in the associated message, such as `header.stamp` */
  messageTime: bigint;
  /** Coordinate frame this Renderable exists in */
  frameId: string;
  /** Settings tree path where errors will be displayed */
  settingsPath: ReadonlyArray<string>;
  /** User-customizable settings for this Renderable */
  settings: BaseSettings;
};

/**
 * Renderables are generic THREE.js scene graph entities with additional
 * properties from `BaseUserData` that allow coordinate frame transforms to
 * automatically be applied and settings tree errors to be displayed.
 *
 * TRenderer may be set to `undefined` to opt out of access to the bloated Renderer interface.
 */
export class Renderable<
  TUserData extends ChildUserData = BaseUserData,
  TRenderer extends Renderer | undefined = Renderer,
>
  extends THREE.Object3D
{
  /** Allow this Renderable to be selected during picking and shown in the Object Details view */
  public readonly pickable: boolean = true;
  /**
   * Use a second picking pass for this Renderable to select a single numeric instanceId. This
   * instanceId can be passed to `instanceDetails()` to get more information about the instance.
   */
  public readonly pickableInstances: boolean = false;
  /**
   * Whether an instance number is the same place in the next message, as for the cells of a grid.
   * Unlike the points of a cloud, those can be compared after a step.
   */
  public readonly hasFixedInstances: boolean = false;
  /** Whether `name` tells it from all others of its kind, so that it is found again after a seek */
  public readonly hasOwnName: boolean = true;
  /** A reference to the parent `Renderer` that owns the scene graph containing this object */
  protected readonly renderer: TRenderer;
  /** Additional data associated with this entity */
  public override userData: TUserData;

  public constructor(name: string, renderer: TRenderer, userData: TUserData) {
    super();
    this.name = name;
    this.renderer = renderer;
    this.userData = userData;
  }

  /**
   * Dispose of any unmanaged resources uniquely associated with this Renderable
   * such as GPU buffers.
   */
  public override dispose(): void {
    this.children.length = 0;
  }

  /**
   * A unique identifier for this Renderable, taken from the associated message.
   */
  public idFromMessage(): number | string | undefined {
    return undefined;
  }

  /**
   * The name of the variable that will be set to `idFromMessage()` on user selection.
   */
  public selectedIdVariable(): string | undefined {
    return undefined;
  }

  /**
   * Return a Plain Old JavaScript Object (POJO) representation of this Renderable.
   */
  public details(): Record<string, RosValue> {
    return {};
  }

  /**
   * Return topic if one exists on the userData.
   */
  // eslint-disable-next-line @digitalis/no-getters-setters
  public get topic(): TUserData["topic"] {
    return this.userData.topic;
  }

  /**
   * Return pose as defined in userData
   */
  // eslint-disable-next-line @digitalis/no-getters-setters
  public get pose(): Pose {
    return this.userData.pose;
  }
  /**
   * Return a Plain Old JavaScript Object (POJO) representation of a specific
   * visual instance rendered by this Renderable.
   */
  public instanceDetails(_instanceId: number): Record<string, RosValue> | undefined {
    return undefined;
  }

  /** Tells which part of this Renderable `object`, a descendant of it, is */
  public objectDetails(_object: THREE.Object3D): Record<string, RosValue> | undefined {
    return undefined;
  }

  /**
   * Reads values that `details()` and `instanceDetails()` can't give yet, e.g. from the recording.
   * Resolves to whether they have them now; undefined if there is nothing to read.
   */
  public loadDetails(): Promise<boolean> | undefined {
    return undefined;
  }

  /**
   * What to select for a pick of this Renderable that hit `object`, drawn at `drawnAt`
   * (performance.now()): an object that draws several things in one may stand for one of them.
   * "stale" if this changed so much since then that it can't tell.
   */
  public pickedPart(
    _object: THREE.Object3D,
    instanceId: number | undefined,
    _drawnAt: number,
  ): PickedPart | "stale" {
    return {
      renderable: this as unknown as Renderable,
      instanceIndex: this.pickableInstances ? instanceId : undefined,
    };
  }

  /** The object that counts as one with this when looking for what is behind it */
  public pickedWith(): THREE.Object3D {
    return this;
  }

  /**
   * Pose within this object of the part the user selected, e.g. one point of a cloud or the only
   * cube of an entity. "origin" if only the object's origin is known, not where the selected part
   * is; "gone" if the object no longer has that part.
   */
  public partPose(_instanceId: number | undefined): Pose | "origin" | "gone" | undefined {
    return undefined;
  }
}
