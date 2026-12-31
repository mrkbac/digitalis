// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { MeshoptDecoder } from "meshoptimizer/decoder";
import * as THREE from "three";
import dracoDecoderWasmUrl from "three/examples/jsm/libs/draco/draco_decoder.wasm";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

import Logger from "@digitalis/log";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { toError } from "@digitalis/suite-base/util/toError";

import { disposeMeshesRecursive } from "./dispose";
import { isTiff, tiffToPng } from "./tiffToPng";

const log = Logger.getLogger(__filename);

export type MeshUpAxis = "y_up" | "z_up";

export type UpAxes = {
  ignoreColladaUpAxis: boolean;
  /** Undefined: what RViz does with that kind of file */
  meshUpAxis: MeshUpAxis | undefined;
};

type UpAxisSetting = keyof UpAxes;

/** What decides which way a model is up. Kept in the model's userData, for its copies. */
type ModelUpAxis = {
  setting: UpAxisSetting;
  /** Without a setting */
  fileUpAxis: MeshUpAxis;
};

export type ModelCacheOptions = {
  edgeMaterial: THREE.Material;
  upAxes: UpAxes;
  /** Called once per setting, when the first model that depends on it is loaded */
  onUpAxisSettingUsed?: () => void;
  fetchAsset: BuiltinPanelExtensionContext["unstable_fetchAsset"];
};

type LoadModelOptions = {
  overrideMediaType?: string;
  /** A URL to e.g. a URDf which may be used to resolve mesh package:// URLs */
  referenceUrl?: string;
  /**
   * Cache key to use instead of the URL. Required for one-shot URLs (e.g. `blob:` URLs of embedded
   * model data), which differ on every load and would otherwise add a cache entry per load.
   */
  cacheKey?: string;
};

export type LoadedModel = (THREE.Group | THREE.Scene) & { hasEmbeddedMaterials?: boolean };

type ErrorCallback = (err: Error) => void;

const DEFAULT_COLOR = new THREE.Color(0x248eff);

const GLTF_MIME_TYPES = ["model/gltf", "model/gltf-binary", "model/gltf+json"];
// Sourced from <https://github.com/Ultimaker/Cura/issues/4141>
const STL_MIME_TYPES = ["model/stl", "model/x.stl-ascii", "model/x.stl-binary", "application/sla"];
const DAE_MIME_TYPES = ["model/vnd.collada+xml"];
const OBJ_MIME_TYPES = ["model/obj", "text/prs.wavefront-obj"];
const MTL_TEXTURE_FIELDS = [
  "map_kd",
  "map_ks",
  "map_ke",
  "norm",
  "map_bump",
  "bump",
  "disp",
  "map_d",
] as const;

export class ModelCache {
  #textDecoder = new TextDecoder();
  // Retain partial-load warnings for every consumer of a cached model.
  #models = new Map<string, Promise<{ model: LoadedModel | undefined; errors: Error[] }>>();
  #objectUrls = new Map<string, string>();
  #disposed = false;
  #dracoLoader?: DRACOLoader;
  #upAxes: UpAxes;
  #usedUpAxisSettings = new Set<UpAxisSetting>();

  public constructor(private readonly options: ModelCacheOptions) {
    this.#upAxes = options.upAxes;
  }

  /** The settings that change how a loaded model stands. A COLLADA file that is Z-up needs none. */
  public usedUpAxisSettings(): ReadonlySet<UpAxisSetting> {
    return this.#usedUpAxisSettings;
  }

  /** Models that are already in a scene also need {@link applyUpAxes} */
  public setUpAxes(upAxes: UpAxes): void {
    this.#upAxes = upAxes;
  }

  /**
   * Turns the models under `root`, which come from this cache or are copies of its models, to the
   * ROS [REP-0103](https://www.ros.org/reps/rep-0103.html) convention of Z-up
   */
  public applyUpAxes(root: THREE.Object3D): void {
    root.traverse((object) => {
      const upAxis = object.userData.upAxis as ModelUpAxis | undefined;
      if (upAxis) {
        const isYUp =
          upAxis.setting === "meshUpAxis"
            ? (this.#upAxes.meshUpAxis ?? upAxis.fileUpAxis) === "y_up"
            : !this.#upAxes.ignoreColladaUpAxis;
        object.rotation.x = isYUp ? Math.PI / 2 : 0;
      }
    });
  }

  #useUpAxisSetting(model: LoadedModel, setting: UpAxisSetting, fileUpAxis: MeshUpAxis): void {
    model.userData.upAxis = { setting, fileUpAxis } satisfies ModelUpAxis;
    if (!this.#usedUpAxisSettings.has(setting)) {
      this.#usedUpAxisSettings.add(setting);
      this.options.onUpAxisSettingUsed?.();
    }
  }

  public async load(
    url: string,
    opts: LoadModelOptions,
    reportError: ErrorCallback,
  ): Promise<LoadedModel | undefined> {
    if (url.startsWith("blob:") && opts.cacheKey == undefined) {
      throw new Error("ModelCache.load() needs a cacheKey for blob: URLs");
    }
    const key = JSON.stringify([opts.cacheKey ?? url, opts.referenceUrl, opts.overrideMediaType])!;
    let promise = this.#models.get(key);
    if (!promise) {
      const errors: Error[] = [];
      promise = this.#loadModel(url, opts, (error) => {
        errors.push(error);
      })
        .then((model) => ({ model: addEdges(model, this.options.edgeMaterial), errors }))
        .catch((err: unknown) => {
          this.#models.delete(key);
          errors.push(toError(err));
          return { model: undefined, errors };
        });
      this.#models.set(key, promise);
    }
    const { model, errors } = await promise;
    for (const error of errors) {
      reportError(error);
    }
    if (model) {
      this.applyUpAxes(model);
    }
    return model;
  }

  async #loadModel(
    requestedUrl: string,
    options: LoadModelOptions,
    reportError: ErrorCallback,
  ): Promise<LoadedModel> {
    const GLB_MAGIC = 0x676c5446; // "glTF"

    const asset = await this.options.fetchAsset(requestedUrl, {
      referenceUrl: options.referenceUrl,
    });

    const url = asset.uri;
    const extension = new URL(url).pathname.toLowerCase();
    const buffer = asset.data;
    if (buffer.byteLength < 4) {
      throw new Error(`${buffer.byteLength} bytes received`);
    }
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const contentType = options.overrideMediaType ?? asset.mediaType ?? "";
    // Copy to respect `byteOffset` and `byteLength`: the three.js glTF and STL loaders only accept
    // an ArrayBuffer instance
    const copyBuffer = () =>
      (buffer.buffer as ArrayBuffer).slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      );

    // Check if this is a glTF .glb or .gltf file
    if (
      GLB_MAGIC === view.getUint32(0, false) ||
      GLTF_MIME_TYPES.includes(contentType) ||
      extension.endsWith(".glb") ||
      extension.endsWith(".gltf")
    ) {
      return await this.#loadGltf(url, copyBuffer(), reportError);
    }

    // Check if this is a STL file based on content-type or file extension
    if (STL_MIME_TYPES.includes(contentType) || extension.endsWith(".stl")) {
      return this.#loadSTL(url, copyBuffer());
    }

    // Check if this is a COLLADA file based on content-type or file extension
    if (DAE_MIME_TYPES.includes(contentType) || extension.endsWith(".dae")) {
      const text = this.#textDecoder.decode(buffer);
      return await this.#loadCollada(url, text, reportError);
    }

    // Check if this is an OBJ file based on content-type or file extension
    if (OBJ_MIME_TYPES.includes(contentType) || extension.endsWith(".obj")) {
      const text = this.#textDecoder.decode(buffer);
      return await this.#loadOBJ(url, text, reportError);
    }

    throw new Error(`Unknown ${buffer.byteLength} byte mesh (content-type: "${contentType}")`);
  }

  async #loadGltf(
    url: string,
    buffer: ArrayBuffer,
    reportError: ErrorCallback,
  ): Promise<LoadedModel> {
    const onError = this.#assetErrorHandler("GLTF", url, reportError);

    const manager = new THREE.LoadingManager(undefined, undefined, onError);
    const view = new DataView(buffer);
    const jsonText =
      view.getUint32(0, false) === 0x676c5446
        ? this.#textDecoder.decode(new Uint8Array(buffer, 20, view.getUint32(12, true)))
        : this.#textDecoder.decode(buffer);
    const json = JSON.parse(jsonText) as {
      buffers?: { uri?: string }[];
      images?: { uri?: string }[];
    };
    const buffers = (json.buffers ?? []).flatMap(({ uri }) => (uri ? [uri] : []));
    await this.#prepareResources(
      url,
      [...buffers, ...(json.images ?? []).flatMap(({ uri }) => (uri ? [uri] : []))],
      manager,
      onError,
      buffers,
    );
    const gltfLoader = new GLTFLoader(manager);
    gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    gltfLoader.setDRACOLoader(this.#getDracoLoader(manager));

    manager.itemStart(url);
    const gltf = await gltfLoader.parseAsync(buffer, "");
    manager.itemEnd(url);

    // glTF is Y-up by spec, but many robot meshes are exported Z-up anyway, so honor the mesh up
    // axis setting like STL and OBJ do.
    this.#useUpAxisSetting(gltf.scene, "meshUpAxis", "y_up");

    return gltf.scene;
  }

  #loadSTL(url: string, buffer: ArrayBuffer): LoadedModel {
    // three.js would first make room for all triangles that the file claims, maybe gigabytes
    const isText = this.#textDecoder
      .decode(new Uint8Array(buffer).subarray(0, 10))
      .includes("solid");
    const triangles = buffer.byteLength < 84 ? Infinity : new DataView(buffer).getUint32(80, true);
    if (!isText && buffer.byteLength < 84 + triangles * 50) {
      throw new Error("Not an STL file, or only a part of one");
    }

    // STL files do not reference any external assets, no LoadingManager needed
    const stlLoader = new STLLoader();
    const bufferGeometry = stlLoader.parse(buffer);
    log.debug(`Finished loading STL from ${url}`);
    const material = new THREE.MeshStandardMaterial({
      name: url.slice(-32), // truncate to 32 characters
      color: DEFAULT_COLOR,
      metalness: 0,
      roughness: 1,
      dithering: true,
    });
    const mesh = new THREE.Mesh(bufferGeometry, material);
    const group = new THREE.Group();
    group.add(mesh);
    this.#useUpAxisSetting(group, "meshUpAxis", "z_up");

    return group;
  }

  async #loadCollada(url: string, text: string, reportError: ErrorCallback): Promise<LoadedModel> {
    const onError = this.#assetErrorHandler("COLLADA", url, reportError);

    // The three.js ColladaLoader handles <up_axis> by detecting Z_UP and simply
    // applying a scene rotation. Since Studio is already Z_UP, we do our own
    // <up_axis> handling and skip rotation entirely for the Z_UP case
    const xml = new DOMParser().parseFromString(text, "application/xml");
    const upAxis = (xml.querySelector("up_axis")?.textContent ?? "Y_UP").trim().toUpperCase();
    xml.querySelectorAll("up_axis").forEach((node) => {
      node.remove();
    });

    const texturesReady = Promise.withResolvers<void>();
    const manager = new THREE.LoadingManager(texturesReady.resolve, undefined, onError);
    const images = [...xml.querySelectorAll("library_images image init_from")];
    const imageUris = images.map((node) =>
      (node.querySelector("ref")?.textContent ?? node.textContent).trim(),
    );
    const missing = await this.#prepareResources(url, imageUris.filter(Boolean), manager, onError);
    images.forEach((node, index) => {
      if (imageUris[index] && missing.has(new URL(imageUris[index], url).toString())) {
        node.closest("image")?.remove();
      }
    });
    const xmlText = xml.documentElement.outerHTML;
    const daeLoader = new ColladaLoader(manager);

    manager.itemStart(url);
    const dae = daeLoader.parse(xmlText, "");
    manager.itemEnd(url);
    await texturesReady.promise;
    if (dae == undefined) {
      throw new Error(`Failed to parse COLLADA model "${url}"`);
    }

    if (upAxis === "Y_UP") {
      this.#useUpAxisSetting(dae.scene, "ignoreColladaUpAxis", "y_up");
    }

    return fixDaeMaterials(dae.scene);
  }

  async #loadOBJ(url: string, text: string, reportError: ErrorCallback): Promise<LoadedModel> {
    const onError = this.#assetErrorHandler("OBJ", url, reportError);

    const manager = new THREE.LoadingManager(undefined, undefined, onError);
    const objLoader = new OBJLoader(manager);
    const libraries = [...text.matchAll(/^\s*mtllib\s+(.+)$/gm)].map((match) => match[1]!.trim());
    const materials = new MTLLoader().parse("", "");
    for (const library of libraries) {
      const materialUrl = new URL(library, url).toString();
      try {
        const asset = await this.options.fetchAsset(materialUrl, { referenceUrl: url });
        const creator = new MTLLoader(manager).parse(this.#textDecoder.decode(asset.data), "");
        const textures = Object.values(creator.materialsInfo).flatMap((info) =>
          MTL_TEXTURE_FIELDS.flatMap((key) =>
            info[key] ? [creator.getTextureParams(info[key], {}).url] : [],
          ),
        );
        // Each MTL has its own base directory and URL map.
        const texturesReady = Promise.withResolvers<void>();
        const materialManager = new THREE.LoadingManager(texturesReady.resolve, undefined, onError);
        const missing = await this.#prepareResources(asset.uri, textures, materialManager, onError);
        for (const info of Object.values(creator.materialsInfo)) {
          for (const key of MTL_TEXTURE_FIELDS) {
            const value = info[key];
            if (
              value &&
              missing.has(new URL(creator.getTextureParams(value, {}).url, asset.uri).toString())
            ) {
              delete info[key];
            }
          }
        }
        creator.setManager(materialManager);
        materialManager.itemStart(asset.uri);
        creator.preload();
        materialManager.itemEnd(asset.uri);
        await texturesReady.promise;
        Object.assign(materials.materials, creator.materials);
      } catch (error) {
        if (this.#disposed) {
          throw error;
        }
        onError(materialUrl);
      }
    }
    const hasEmbeddedMaterials = Object.keys(materials.materials).length > 0;
    if (hasEmbeddedMaterials) {
      objLoader.setMaterials(materials);
    }

    manager.itemStart(url);
    const group: LoadedModel = objLoader.parse(text);
    group.hasEmbeddedMaterials = hasEmbeddedMaterials;
    manager.itemEnd(url);

    this.#useUpAxisSetting(group, "meshUpAxis", "z_up");

    return fixObjMaterials(group);
  }

  #assetErrorHandler(
    kind: string,
    url: string,
    reportError: ErrorCallback,
  ): (assetUrl: string) => void {
    return (assetUrl: string): void => {
      const originalUrl = this.#objectUrls.get(assetUrl) ?? assetUrl;
      log.error(`Failed to load ${kind} asset "${originalUrl}" for "${url}"`);
      reportError(new Error(`Failed to load ${kind} asset "${originalUrl}"`));
    };
  }

  // singleton dracoloader
  #getDracoLoader(manager: THREE.LoadingManager): DRACOLoader {
    let dracoLoader = this.#dracoLoader;
    if (!dracoLoader) {
      dracoLoader = createBundledDracoLoader(manager);
      this.#dracoLoader = dracoLoader;
    }

    dracoLoader.manager = manager;
    return dracoLoader;
  }

  async #prepareResources(
    url: string,
    resources: string[],
    manager: THREE.LoadingManager,
    onError: (url: string) => void,
    requiredResources: string[] = [],
  ): Promise<Set<string>> {
    const missing = new Set<string>();
    // LoadingManager requires a synchronous URL modifier, so fetch dependencies before parsing.
    const assets = await Promise.all(
      [...new Set(resources)]
        .filter((resource) => !/^(data|blob):/i.test(resource))
        .map(async (resource) => {
          const resolved = new URL(resource, url).toString();
          try {
            const asset = await this.options.fetchAsset(resolved, { referenceUrl: url });
            // Only textures are converted; binary buffers may start with TIFF-like bytes.
            const blob =
              !requiredResources.includes(resource) && isTiff(asset.data)
                ? await tiffToPng(asset.data)
                : new Blob([new Uint8Array(asset.data)], { type: asset.mediaType });
            return [resolved, blob] as const;
          } catch (error) {
            if (requiredResources.includes(resource)) {
              throw error;
            }
            missing.add(resolved);
            onError(resolved);
            return undefined;
          }
        }),
    );
    if (this.#disposed) {
      throw new Error("Model cache was disposed while loading assets");
    }
    const urls = new Map<string, string>();
    for (const entry of assets) {
      if (!entry) {
        continue;
      }
      const [resolved, blob] = entry;
      // oxlint-disable-next-line @digitalis/no-object-url -- tracked in #objectUrls, revoked in dispose()
      const objectUrl = URL.createObjectURL(blob);
      this.#objectUrls.set(objectUrl, resolved);
      urls.set(resolved, objectUrl);
    }
    manager.setURLModifier((resource) => {
      const resolved = new URL(resource, url).toString();
      if (missing.has(resolved)) {
        throw new Error(`Missing optional model asset: ${resolved}`);
      }
      return urls.get(resolved) ?? resource;
    });
    return missing;
  }

  public dispose(): void {
    this.#disposed = true;
    for (const objectUrl of this.#objectUrls.keys()) {
      URL.revokeObjectURL(objectUrl);
    }
    this.#objectUrls.clear();
    for (const promise of this.#models.values()) {
      void promise.then(({ model }) => {
        if (model) {
          disposeMeshesRecursive(model);
        }
      });
    }
    this.#models.clear();
    // DRACOLoader is only loader that needs to be disposed because it uses a webworker
    this.#dracoLoader?.dispose();
    this.#dracoLoader = undefined;
  }
}

export const EDGE_LINE_SEGMENTS_NAME = "edges";
function addEdges(model: LoadedModel, edgeMaterial: THREE.Material): LoadedModel {
  const edgesToAdd: [edges: THREE.LineSegments, parent: THREE.Object3D][] = [];

  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }

    // Draw edges for all meshes
    const edgesGeometry = new THREE.EdgesGeometry(child.geometry, 40);
    const line = new THREE.LineSegments(edgesGeometry, edgeMaterial);
    line.name = EDGE_LINE_SEGMENTS_NAME;
    edgesToAdd.push([line, child]);
  });

  for (const [line, parent] of edgesToAdd) {
    parent.add(line);
  }
  return model;
}

function fixDaeMaterials(model: LoadedModel): LoadedModel {
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }

    if (child.material instanceof THREE.MeshLambertMaterial) {
      const material = toStandard(child.material);
      child.material.dispose();
      child.material = material;
    } else if (child.material instanceof THREE.MeshStandardMaterial) {
      child.material.dithering = true;
    }
  });
  return model;
}

function fixObjMaterials(model: LoadedModel): LoadedModel {
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }

    if (child.material instanceof THREE.MeshPhongMaterial) {
      const material = toStandard(child.material);
      child.material.dispose();
      child.material = material;
    } else if (child.material instanceof THREE.MeshStandardMaterial) {
      child.material.metalness = 0;
      child.material.roughness = 1;
      child.material.dithering = true;
    }
  });
  return model;
}

function toStandard(
  material: THREE.MeshPhongMaterial | THREE.MeshLambertMaterial,
): THREE.MeshStandardMaterial {
  const standard = new THREE.MeshStandardMaterial({ name: material.name });
  const shininess = (material as Partial<THREE.MeshPhongMaterial>).shininess ?? 0; // [0-100]

  // MeshStandardMaterial.copy() assumes the normalScale property exists, which
  // is true for other MeshStandardMaterials or MeshPhongMaterial but not
  // MeshLambertMaterial. Default initialize this property if needed so the
  // `standard.copy(material)` below succeeds
  const maybePhong = material as Partial<THREE.MeshPhongMaterial>;
  maybePhong.normalScale ??= new THREE.Vector2(1, 1);

  standard.copy(material);
  standard.metalness = 0;
  standard.roughness = 1 - shininess / 100;
  standard.dithering = true;
  return standard;
}

const dracoWasmWrapperUrl = new URL(
  "three/examples/jsm/libs/draco/draco_wasm_wrapper.js",
  import.meta.url,
).toString();

/** A DRACOLoader with the WebAssembly decoder that point clouds use too (util/draco). */
export function createBundledDracoLoader(manager?: THREE.LoadingManager): DRACOLoader {
  return new DRACOLoader(manager).setDecoderPath({
    js: dracoWasmWrapperUrl,
    wasm: dracoDecoderWasmUrl,
  });
}
