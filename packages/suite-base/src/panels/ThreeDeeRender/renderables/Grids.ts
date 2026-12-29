// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { t } from "i18next";
import * as _ from "lodash-es";

import Logger from "@digitalis/log";
import { SettingsTreeAction } from "@digitalis/suite";

import { BaseUserData, Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { SceneExtension } from "../SceneExtension";
import { SettingsTreeEntry } from "../SettingsManager";
import { stringToRgba } from "../color";
import { vec3TupleApproxEquals } from "../math";
import { ColorRGBA, Marker, MarkerType, Vector3 } from "../ros";
import { CustomLayerSettings } from "../settings";
import {
  GRID_DEFAULTS,
  GRID_LAYER_ID,
  gridSettingsNode,
  NEW_GRID_SETTINGS,
} from "../settingsNodes/layers";
import { makePose, xyzrpyToPose } from "../transforms";
import { normalizeMarker } from "./Markers";
import { RenderableLineList } from "./markers/RenderableLineList";

const log = Logger.getLogger(__filename);

export type LayerSettingsGrid = CustomLayerSettings & {
  layerId: "foxglove.Grid";
  frameId: string | undefined;
  size: number;
  divisions: number;
  lineWidth: number;
  /** Unset: a neutral gray that follows the color scheme */
  color: string | undefined;
  /** The grid thins out toward its edges, with every 10th line reaching farther */
  fadeOut: boolean;
  position: [number, number, number];
  rotation: [number, number, number];
};

const LAYER_ID = GRID_LAYER_ID;
const LINE_OPTIONS = { worldUnits: false };

const DEFAULT_SETTINGS = GRID_DEFAULTS;

const NEUTRAL_COLOR = { dark: "rgba(255, 255, 255, 0.2)", light: "rgba(0, 0, 0, 0.45)" };
/** Opacity of minor lines relative to the major ones */
const MINOR_OPACITY = 0.6;

export type GridUserData = BaseUserData & {
  settings: LayerSettingsGrid;
  lineList: RenderableLineList;
};

export class GridRenderable extends Renderable<GridUserData> {
  public override dispose(): void {
    this.userData.lineList.dispose();
    super.dispose();
  }
}

export class Grids extends SceneExtension<GridRenderable> {
  public static extensionId = "foxglove.Grids";
  public constructor(renderer: Renderer) {
    super(Grids.extensionId, renderer);

    renderer.addCustomLayerAction({
      layerId: LAYER_ID,
      label: t("threeDee:addGrid"),
      icon: "Grid",
      handler: this.#handleAddGrid,
    });

    renderer.on("transformTreeUpdated", this.#handleTransformTreeUpdated);

    // Load existing grid layers from the config
    for (const [instanceId, entry] of Object.entries(renderer.config.layers)) {
      if (entry?.layerId === LAYER_ID) {
        this.#updateGrid(instanceId, entry as Partial<LayerSettingsGrid>);
      }
    }
  }

  public override dispose(): void {
    this.renderer.off("transformTreeUpdated", this.#handleTransformTreeUpdated);
    super.dispose();
  }

  public override removeAllRenderables(): void {
    // no-op
  }

  public override setColorScheme(colorScheme: "dark" | "light"): void {
    for (const { userData } of this.renderables.values()) {
      if (userData.settings.color == undefined) {
        userData.lineList.update(createMarker(userData.settings, colorScheme), undefined);
      }
    }
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    const handler = this.handleSettingsAction;
    const entries: SettingsTreeEntry[] = [];
    for (const [instanceId, layerConfig] of Object.entries(this.renderer.config.layers)) {
      if (layerConfig?.layerId !== LAYER_ID) {
        continue;
      }

      const config = layerConfig as Partial<LayerSettingsGrid>;
      entries.push({
        path: ["layers", instanceId],
        node: { ...gridSettingsNode(config, this.renderer.coordinateFrameList), handler },
      });

      // Create renderables for new grid layers
      if (!this.renderables.has(instanceId)) {
        this.#updateGrid(instanceId, config);
      }
    }
    return entries;
  }

  public override startFrame(
    currentTime: bigint,
    renderFrameId: string,
    fixedFrameId: string,
  ): void {
    // Set the `frameId` to use for `updatePose()`
    for (const renderable of this.renderables.values()) {
      renderable.userData.frameId = renderable.userData.settings.frameId ?? renderFrameId;
    }
    super.startFrame(currentTime, renderFrameId, fixedFrameId);
  }

  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    if (action.action === "reorder-node") {
      return;
    }
    const path = action.payload.path;

    // Handle menu actions (delete)
    if (action.action === "perform-node-action") {
      if (path.length === 2 && action.payload.id === "delete") {
        const instanceId = path[1]!;

        // Remove this instance from the config
        this.renderer.updateConfig((draft) => {
          delete draft.layers[instanceId];
        });

        // Remove the renderable
        this.#updateGrid(instanceId, undefined);

        // Update the settings tree
        this.updateSettingsTree();
        this.renderer.updateCustomLayersCount();
      }
      return;
    }

    if (path.length !== 3) {
      return; // Doesn't match the pattern of ["layers", instanceId, field]
    }

    this.saveSetting(path, action.payload.value);

    const instanceId = path[1]!;
    const settings = this.renderer.config.layers[instanceId] as
      | Partial<LayerSettingsGrid>
      | undefined;
    this.#updateGrid(instanceId, settings);
  };

  #handleAddGrid = (instanceId: string): void => {
    log.info(`Creating ${LAYER_ID} layer ${instanceId}`);

    const config: LayerSettingsGrid = { ...DEFAULT_SETTINGS, ...NEW_GRID_SETTINGS, instanceId };

    // Add this instance to the config
    this.renderer.updateConfig((draft) => {
      const maxOrderLayer = _.maxBy(Object.values(draft.layers), (layer) => layer?.order);
      const order = 1 + (maxOrderLayer?.order ?? 0);
      draft.layers[instanceId] = { ...config, order };
    });

    // Add a renderable
    this.#updateGrid(instanceId, config);

    // Update the settings tree
    this.updateSettingsTree();
  };

  #handleTransformTreeUpdated = (): void => {
    this.updateSettingsTree();
  };

  #updateGrid(instanceId: string, settings: Partial<LayerSettingsGrid> | undefined): void {
    let renderable = this.renderables.get(instanceId);

    // Handle deletes
    if (settings == undefined) {
      if (renderable != undefined) {
        renderable.userData.lineList.dispose();
        this.remove(renderable);
        this.renderables.delete(instanceId);
      }
      return;
    }

    const newSettings = { ...DEFAULT_SETTINGS, ...settings };
    if (!renderable) {
      renderable = this.#createRenderable(instanceId, newSettings);
      renderable.userData.pose = xyzrpyToPose(newSettings.position, newSettings.rotation);
    }

    const prevSettings = renderable.userData.settings;
    const markersEqual =
      newSettings.size === prevSettings.size &&
      newSettings.divisions === prevSettings.divisions &&
      newSettings.frameId === prevSettings.frameId &&
      newSettings.lineWidth === prevSettings.lineWidth &&
      newSettings.color === prevSettings.color &&
      newSettings.fadeOut === prevSettings.fadeOut;

    renderable.userData.settings = newSettings;

    // If the marker settings changed, generate a new marker and update the renderable
    if (!markersEqual) {
      const marker = createMarker(newSettings, this.renderer.colorScheme);
      renderable.userData.lineList.update(marker, undefined);
      setLinePasses(renderable.userData.lineList, newSettings);
    }

    // Update the pose if it changed
    if (
      !vec3TupleApproxEquals(newSettings.position, prevSettings.position) ||
      !vec3TupleApproxEquals(newSettings.rotation, prevSettings.rotation)
    ) {
      renderable.userData.pose = xyzrpyToPose(newSettings.position, newSettings.rotation);
    }
  }

  #createRenderable(instanceId: string, settings: LayerSettingsGrid): GridRenderable {
    const marker = createMarker(settings, this.renderer.colorScheme);
    const lineListId = `${instanceId}:LINE_LIST`;
    const lineList = new RenderableLineList(
      lineListId,
      marker,
      undefined,
      this.renderer,
      LINE_OPTIONS,
    );
    setLinePasses(lineList, settings);
    const renderable = new GridRenderable(instanceId, this.renderer, {
      receiveTime: 0n,
      messageTime: 0n,
      frameId: "", // This will be updated in `startFrame()`
      pose: makePose(),
      settingsPath: ["layers", instanceId],
      settings,
      lineList,
    });
    renderable.add(lineList);

    this.add(renderable);
    this.renderables.set(instanceId, renderable);
    return renderable;
  }
}

/**
 * The prepass keeps the overlapping corners of transparent lines from blending twice. That can't be
 * seen on faint straight lines, which cover much of the screen, so they are drawn once.
 */
function setLinePasses(lineList: RenderableLineList, { fadeOut }: LayerSettingsGrid): void {
  lineList.linePrepass.visible = !fadeOut;
  lineList.line.material.stencilWrite = !fadeOut;
}

const MAJOR_LINE_EVERY = 10;
/** How far lines that aren't major reach, as a share of the grid's half size */
const MINOR_REACH = 0.35;
/** Even, so that a line is strongest where it passes the center */
const FADE_SEGMENTS = 8;

function createMarker(settings: LayerSettingsGrid, colorScheme: "dark" | "light"): Marker {
  const { size, divisions } = settings;
  // A single cell has no line inside it that could fade
  const fadeOut = settings.fadeOut && divisions > 1;
  const step = size / divisions;
  const halfSize = size / 2;
  const points: Vector3[] = [];
  const colors: ColorRGBA[] = [];
  const color = { r: 1, g: 1, b: 1, a: 1 };
  stringToRgba(color, settings.color ?? NEUTRAL_COLOR[colorScheme]);

  /** One line along x or y at `offset`, drawn from -reach to reach */
  const addLine = (axis: "x" | "y", offset: number, reach: number, segments: number) => {
    for (let i = 0; i < segments * 2; i++) {
      const along = -reach + (2 * reach * ((i + 1) >> 1)) / segments;
      points.push(axis === "x" ? { x: along, y: offset, z: 0 } : { x: offset, y: along, z: 0 });
    }
  };

  // Create a grid of line segments centered around <0, 0>
  for (let i = 0; i <= divisions; i++) {
    const offset = -halfSize + i * step;
    if (!fadeOut) {
      addLine("y", offset, halfSize, 1);
      addLine("x", offset, halfSize, 1);
      continue;
    }
    // Counted from the center to both sides
    const isMajor = Math.floor(Math.abs(i - divisions / 2)) % MAJOR_LINE_EVERY === 0;
    const radius = isMajor ? halfSize : halfSize * MINOR_REACH;
    if (Math.abs(offset) >= radius) {
      continue;
    }
    const first = points.length;
    const reach = Math.sqrt(radius * radius - offset * offset);
    addLine("y", offset, reach, FADE_SEGMENTS);
    addLine("x", offset, reach, FADE_SEGMENTS);
    for (const point of points.slice(first)) {
      const fade = 1 - Math.hypot(point.x, point.y) / radius;
      colors.push({ ...color, a: color.a * Math.max(0, fade) * (isMajor ? 1 : MINOR_OPACITY) });
    }
  }

  // header.frame_id is unused, settings.frameId is used instead
  return normalizeMarker({
    type: MarkerType.LINE_LIST,
    scale: { x: settings.lineWidth, y: 1, z: 1 },
    color,
    colors,
    frame_locked: true,
    points,
  });
}
