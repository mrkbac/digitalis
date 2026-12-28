/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import type { Mock } from "vitest";
import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { SettingsTreeAction } from "@digitalis/suite";
import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_CAMERA_STATE } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { DEFAULT_PUBLISH_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/PublishSettings";

import { RendererConfig } from "../IRenderer";
import { Grids, LayerSettingsGrid } from "./Grids";

vi.mock("three/examples/jsm/libs/draco/draco_decoder.wasm", () => ({ default: "" }));

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: undefined,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

const defaultRendererConfig: RendererConfig = {
  cameraState: DEFAULT_CAMERA_STATE,
  followMode: "follow-pose",
  followTf: undefined,
  fixedFrame: undefined,
  scene: {},
  transforms: {},
  topics: {},
  layers: {},
  publish: DEFAULT_PUBLISH_SETTINGS,
  imageMode: {},
};

const fetchAsset = async (uri: string, options?: { signal?: AbortSignal }): Promise<Asset> => {
  const response = await fetch(uri, options);
  return {
    uri,
    data: new Uint8Array(await response.arrayBuffer()),
    mediaType: response.headers.get("content-type") ?? undefined,
  };
};

const defaultRendererProps = {
  config: defaultRendererConfig,
  interfaceMode: "3d" as const,
  fetchAsset,
  testOptions: {},
  customCameraModels: new Map(),
};

describe("Grids", () => {
  let canvas: HTMLCanvasElement;
  let parent: HTMLDivElement;
  let renderer: Renderer;

  beforeEach(() => {
    vi.clearAllMocks();
    setupVitestCanvasMock();
    parent = document.createElement("div");
    canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    renderer = new Renderer({ ...defaultRendererProps, canvas });
  });

  afterEach(() => {
    renderer.dispose();
    // jsdom has no WebGPU, so Renderer reports that; not what these tests check.
    (console.warn as Mock).mockClear();
    (console.error as Mock).mockClear();
  });

  describe("handleSettingsAction() - reorder-node action", () => {
    const layerGridId = "foxglove.Grid";
    const layerGrids = "foxglove.Grids";
    it("should return early and not modify config when reorder-node action is received", () => {
      // Given: A Grids extension with an existing grid layer
      const grids = renderer.sceneExtensions.get(layerGrids) as Grids;
      const instanceId = BasicBuilder.string();

      // Add a grid layer to the config
      renderer.updateConfig((draft) => {
        draft.layers[instanceId] = {
          layerId: layerGridId,
          instanceId,
          visible: true,
          label: BasicBuilder.string(),
          order: 1,
        };
      });

      const updateConfigSpy = vi.spyOn(renderer, "updateConfig");
      const updateSettingsTreeSpy = vi.spyOn(grids, "updateSettingsTree");

      const action: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["layers", instanceId],
          targetPath: ["layers", instanceId],
        },
      };

      // When: Handling a reorder-node action
      grids.handleSettingsAction(action);

      // Then: Config should not be updated
      expect(updateConfigSpy).not.toHaveBeenCalled();
      // And: Settings tree should not be updated
      expect(updateSettingsTreeSpy).not.toHaveBeenCalled();
    });

    it("should not process any settings updates when reorder-node action is triggered", () => {
      // Given: A Grids extension with multiple grid layers
      const grids = renderer.sceneExtensions.get(layerGrids) as Grids;
      const instanceId1 = BasicBuilder.string();
      const instanceId2 = BasicBuilder.string();

      renderer.updateConfig((draft) => {
        draft.layers[instanceId1] = {
          layerId: layerGridId,
          instanceId: instanceId1,
          visible: true,
          label: "Grid 1",
          order: 1,
        };
        draft.layers[instanceId2] = {
          layerId: layerGridId,
          instanceId: instanceId2,
          visible: true,
          label: "Grid 2",
          order: 2,
        };
      });

      const saveSettingSpy = vi.spyOn(grids as any, "saveSetting");

      const action: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["layers", instanceId1, "size"],
          targetPath: ["layers", instanceId1, "size"],
        },
      };

      // When: Handling a reorder-node action with a field path
      grids.handleSettingsAction(action);

      // Then: saveSetting should not be called
      expect(saveSettingSpy).not.toHaveBeenCalled();
    });

    it("should not delete renderables when reorder-node action is triggered", () => {
      // Given: A Grids extension with an existing grid layer and renderable
      const grids = renderer.sceneExtensions.get(layerGrids) as Grids;
      const instanceId = BasicBuilder.string();

      renderer.updateConfig((draft) => {
        draft.layers[instanceId] = {
          layerId: layerGridId,
          instanceId,
          visible: true,
          label: BasicBuilder.string(),
          order: 1,
        };
      });

      // Trigger settings tree update to create renderables
      grids.updateSettingsTree();

      const initialRenderableCount = grids.renderables.size;
      const renderable = grids.renderables.get(instanceId);

      const action: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["layers", instanceId],
          targetPath: ["layers", instanceId],
        },
      };

      // When: Handling a reorder-node action
      grids.handleSettingsAction(action);

      // Then: Renderables count should remain the same
      expect(grids.renderables.size).toBe(initialRenderableCount);
      // And: The specific renderable should still exist
      expect(grids.renderables.get(instanceId)).toBe(renderable);
    });

    it("should immediately return without processing any logic for reorder-node action", () => {
      // Given: A Grids extension with an existing grid layer
      const grids = renderer.sceneExtensions.get(layerGrids) as Grids;
      const instanceId = BasicBuilder.string();

      renderer.updateConfig((draft) => {
        draft.layers[instanceId] = {
          layerId: layerGridId,
          instanceId,
          visible: true,
          label: BasicBuilder.string(),
          order: 1,
        };
      });

      const saveSettingSpy = vi.spyOn(grids as any, "saveSetting");
      const updateConfigSpy = vi.spyOn(renderer, "updateConfig");

      const action: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["layers", instanceId, "size"],
          targetPath: ["layers", instanceId, "size"],
        },
      };

      // When: Handling a reorder-node action
      grids.handleSettingsAction(action);

      // Then: saveSetting should not be called
      expect(saveSettingSpy).not.toHaveBeenCalled();
      // And: updateConfig should not be called
      expect(updateConfigSpy).not.toHaveBeenCalled();
    });

    it("should preserve layer order information when reorder-node action is received", () => {
      // Given: A Grids extension with layers having specific order values
      const grids = renderer.sceneExtensions.get(layerGrids) as Grids;
      const instanceId1 = "grid-1";
      const instanceId2 = "grid-2";
      const instanceId3 = "grid-3";

      renderer.updateConfig((draft) => {
        draft.layers[instanceId1] = {
          layerId: layerGridId,
          instanceId: instanceId1,
          visible: true,
          label: "Grid 1",
          order: 1,
        };
        draft.layers[instanceId2] = {
          layerId: layerGridId,
          instanceId: instanceId2,
          visible: true,
          label: "Grid 2",
          order: 2,
        };
        draft.layers[instanceId3] = {
          layerId: layerGridId,
          instanceId: instanceId3,
          visible: true,
          label: "Grid 3",
          order: 3,
        };
      });

      const initialOrder1 = renderer.config.layers[instanceId1]?.order;
      const initialOrder2 = renderer.config.layers[instanceId2]?.order;
      const initialOrder3 = renderer.config.layers[instanceId3]?.order;

      const action: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["layers", instanceId2],
          targetPath: ["layers", instanceId2],
        },
      };

      // When: Handling a reorder-node action
      grids.handleSettingsAction(action);

      // Then: All layer order values should remain unchanged
      expect(renderer.config.layers[instanceId1]?.order).toBe(initialOrder1);
      expect(renderer.config.layers[instanceId2]?.order).toBe(initialOrder2);
      expect(renderer.config.layers[instanceId3]?.order).toBe(initialOrder3);
    });
  });

  describe("look", () => {
    const addGrid = (settings: Partial<LayerSettingsGrid>) => {
      const grids = renderer.sceneExtensions.get("foxglove.Grids") as Grids;
      renderer.updateConfig((draft) => {
        draft.layers.grid = { layerId: "foxglove.Grid", instanceId: "grid", ...settings };
      });
      grids.updateSettingsTree();
      const { lineList } = grids.renderables.get("grid")!.userData;
      return { grids, marker: () => lineList.userData.marker };
    };

    it("keeps the color, size and plain lines of a saved grid in both color schemes", () => {
      const { grids, marker } = addGrid({ size: 10, divisions: 10, color: "#ff0000" });
      for (const scheme of ["dark", "light"] as const) {
        grids.setColorScheme(scheme);
        expect(marker().color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
        expect(marker().colors).toHaveLength(0);
        // 11 lines each way, two ends each
        expect(marker().points).toHaveLength(44);
      }
    });

    it("follows the color scheme without a color", () => {
      const { grids, marker } = addGrid({});
      grids.setColorScheme("dark");
      expect(marker().color.r).toBe(1);
      grids.setColorScheme("light");
      expect(marker().color.r).toBe(0);
    });

    it("fades out toward the edges", () => {
      const { marker } = addGrid({ size: 100, divisions: 100, color: "#ffffff", fadeOut: true });
      const { points, colors } = marker();
      expect(colors).toHaveLength(points.length);
      const alphaAt = (x: number, y: number) =>
        colors[points.findIndex((point) => point.x === x && point.y === y)]?.a;
      expect(alphaAt(0, 0)).toBe(1);
      expect(alphaAt(25, 0)).toBeCloseTo(0.5);
      expect(alphaAt(50, 0)).toBeCloseTo(0);
      expect(Math.max(...points.map(({ x, y }) => Math.hypot(x, y)))).toBeCloseTo(50);
    });

    it.each([1, 2, 5, 11])("is symmetric and visible with %i divisions", (divisions) => {
      const { marker } = addGrid({ size: 10, divisions, fadeOut: true });
      const { points } = marker();
      expect(points.length).toBeGreaterThan(0);
      const keys = (sign: number) =>
        points
          .map(({ x, y }) =>
            `${(sign * x + 0).toFixed(6)},${(sign * y + 0).toFixed(6)}`.replaceAll(
              "-0.000000",
              "0.000000",
            ),
          )
          .sort();
      expect(keys(-1)).toEqual(keys(1));
    });
  });
});
