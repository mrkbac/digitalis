// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { JSDOM } from "jsdom";
import * as THREE from "three";

import { writeTiff } from "@digitalis/suite-base/panels/Map/geotiff/testTiff";

import { MeshUpAxis, ModelCache } from "./ModelCache";
import { decodeTiffToPng } from "./decodeTiffToPng";

vi.mock("three/examples/jsm/libs/draco/draco_decoder.wasm", () => ({
  default: "https://example.com/draco_decoder.wasm",
}));

// Smallest valid glTF: one empty scene
const EMPTY_GLTF = new TextEncoder().encode(
  JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }] }),
);

async function loadGltf(meshUpAxis: MeshUpAxis | undefined) {
  const modelCache = new ModelCache({
    edgeMaterial: new THREE.LineBasicMaterial(),
    upAxes: { ignoreColladaUpAxis: false, meshUpAxis },
    fetchAsset: async (uri) => ({ uri, data: EMPTY_GLTF, mediaType: "model/gltf+json" }),
  });
  const reportError = vi.fn();
  const model = await modelCache.load("file:///example.gltf", {}, reportError);
  expect(reportError).not.toHaveBeenCalled();
  return model!;
}

describe("ModelCache", () => {
  it("rotates Y-up glTF meshes to Z-up", async () => {
    expect((await loadGltf("y_up")).rotation.x).toBeCloseTo(Math.PI / 2);
  });

  it("rotates glTF meshes to Z-up without a setting, unlike STL and OBJ", async () => {
    expect((await loadGltf(undefined)).rotation.x).toBeCloseTo(Math.PI / 2);
  });

  it("leaves glTF meshes alone when the mesh up axis is Z-up", async () => {
    expect((await loadGltf("z_up")).rotation.x).toBe(0);
  });
});

describe("up axis settings", () => {
  const dae = (upAxis: string) =>
    `<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset>${upAxis}</asset><library_visual_scenes><visual_scene id="s"/></library_visual_scenes><scene><instance_visual_scene url="#s"/></scene></COLLADA>`;
  const Y_UP = "<up_axis>Y_UP</up_axis>";

  beforeEach(() => {
    const dom = new JSDOM().window;
    vi.stubGlobal("DOMParser", dom.DOMParser);
    vi.stubGlobal("ProgressEvent", dom.ProgressEvent);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("turns models and their copies when a setting changes", async () => {
    const { cache } = cacheWithAssets({
      "file:///a.dae": dae(Y_UP),
      "file:///a.obj": "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
    });
    const error = vi.fn();
    const scene = new THREE.Scene();
    for (const url of ["file:///a.dae", "file:///a.obj"]) {
      const model = await cache.load(url, {}, error);
      scene.add(new THREE.Group().add(model!.clone(true)));
    }
    expect(error).not.toHaveBeenCalled();
    const tilts = () => scene.children.map((group) => group.children[0]!.rotation.x.toFixed(2));
    expect(tilts()).toEqual(["1.57", "0.00"]);

    cache.setUpAxes({ ignoreColladaUpAxis: true, meshUpAxis: "y_up" });
    cache.applyUpAxes(scene);
    expect(tilts()).toEqual(["0.00", "1.57"]);

    cache.setUpAxes({ ignoreColladaUpAxis: true, meshUpAxis: undefined });
    cache.applyUpAxes(scene);
    expect(tilts()).toEqual(["0.00", "0.00"]);

    // A model that is already loaded follows too
    expect((await cache.load("file:///a.dae", {}, error))!.rotation.x).toBe(0);
  });

  it.each([
    ["a Y-up COLLADA file", "a.dae", dae(Y_UP), ["ignoreColladaUpAxis"]],
    ["a COLLADA file that doesn't say", "a.dae", dae(""), ["ignoreColladaUpAxis"]],
    ["a Z-up COLLADA file", "a.dae", dae("<up_axis>Z_UP</up_axis>"), []],
    ["an OBJ file", "a.obj", "v 0 0 0\n", ["meshUpAxis"]],
  ])("tells which setting matters for %s", async (_name, file, data, expected) => {
    const onUpAxisSettingUsed = vi.fn();
    const { cache } = cacheWithAssets({ [`file:///${file}`]: data }, { onUpAxisSettingUsed });
    const error = vi.fn();
    await cache.load(`file:///${file}`, {}, error);
    expect(error).not.toHaveBeenCalled();
    expect([...cache.usedUpAxisSettings()]).toEqual(expected);
    expect(onUpAxisSettingUsed).toHaveBeenCalledTimes(expected.length);
  });
});

describe("STL", () => {
  const createStl = (triangles: number, claimed = triangles) => {
    const stl = new Uint8Array(84 + triangles * 50);
    new DataView(stl.buffer).setUint32(80, claimed, true);
    return stl;
  };

  it.each([
    ["is cut off", createStl(1, 2)],
    ["is something else", "<!doctype html><title>Not found</title>".padEnd(100, " ")],
    ["is too short", "Not found"],
  ])("reports a file that %s", async (_name, data) => {
    const { cache } = cacheWithAssets({ "file:///a.stl": data });
    const error = vi.fn();
    expect(await cache.load("file:///a.stl", {}, error)).toBeUndefined();
    expect(error).toHaveBeenCalledWith(new Error("Not an STL file, or only a part of one"));
  });

  it.each([
    ["binary", createStl(2)],
    [
      "text",
      "solid\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid",
    ],
  ])("loads a %s file", async (_name, data) => {
    const { cache } = cacheWithAssets({ "file:///a.stl": data });
    const error = vi.fn();
    expect(await cache.load("file:///a.stl", {}, error)).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });
});

const TRIANGLE = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const triangleGltf = (uri: string) => ({
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  buffers: [{ uri, byteLength: TRIANGLE.byteLength }],
  bufferViews: [{ buffer: 0, byteLength: TRIANGLE.byteLength }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
  ],
});

function cacheWithAssets(
  assets: Record<string, string | Uint8Array>,
  {
    canonicalUrl,
    onUpAxisSettingUsed,
  }: { canonicalUrl?: string; onUpAxisSettingUsed?: () => void } = {},
) {
  const fetchAsset = vi.fn(async (uri: string) => {
    const data = assets[uri];
    if (data == undefined) {
      throw new Error(`Missing asset: ${uri}`);
    }
    return {
      uri: canonicalUrl && uri.startsWith("package:") ? canonicalUrl : uri,
      data: typeof data === "string" ? new TextEncoder().encode(data) : data,
    };
  });
  const cache = new ModelCache({
    edgeMaterial: new THREE.LineBasicMaterial(),
    upAxes: { ignoreColladaUpAxis: false, meshUpAxis: "z_up" },
    onUpAxisSettingUsed,
    fetchAsset,
  });
  return { cache, fetchAsset };
}

describe("model dependencies", () => {
  beforeEach(() => {
    vi.stubGlobal("ProgressEvent", new JSDOM().window.ProgressEvent);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([false, true])(
    "loads relative glTF buffers through the asset pipeline (binary: %s)",
    async (binary) => {
      // Given
      const json = JSON.stringify(triangleGltf("../data/triangle%20positions.bin"))!;
      const bytes = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4, " "));
      const glb = new Uint8Array(20 + bytes.length);
      const view = new DataView(glb.buffer);
      view.setUint32(0, 0x676c5446);
      view.setUint32(4, 2, true);
      view.setUint32(8, glb.length, true);
      view.setUint32(12, bytes.length, true);
      view.setUint32(16, 0x4e4f534a, true);
      glb.set(bytes, 20);
      const { cache, fetchAsset } = cacheWithAssets(
        {
          "package://robot/meshes/triangle.gltf": binary ? glb : json,
          "local-asset://folder/data/triangle%20positions.bin": new Uint8Array(TRIANGLE.buffer),
        },
        { canonicalUrl: "local-asset://folder/meshes/triangle.gltf" },
      );
      const revoke = vi.spyOn(URL, "revokeObjectURL");
      const error = vi.fn();
      // When
      const model = await cache.load("package://robot/meshes/triangle.gltf", {}, error);
      // Then
      expect(error).not.toHaveBeenCalled();
      expect((model!.children[0] as THREE.Mesh).geometry.getAttribute("position").count).toBe(3);
      expect(fetchAsset).toHaveBeenCalledWith(
        "local-asset://folder/data/triangle%20positions.bin",
        { referenceUrl: "local-asset://folder/meshes/triangle.gltf" },
      );
      cache.dispose();
      expect(revoke).toHaveBeenCalledWith(expect.stringMatching(/^blob:/));
    },
  );

  it("loads the bundled Draco decoder for a compressed glTF", async () => {
    // Given
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (request: Request) => {
      fetched.push(request.url);
      return new Response(new Uint8Array([1, 2, 3]));
    });
    const messages: { type: string; decoderConfig?: { wasmBinary?: ArrayBuffer } }[] = [];
    // Stands in for the decoder, which only runs in a browser's worker
    vi.stubGlobal(
      "Worker",
      class {
        public onmessage?: (event: { data: unknown }) => void;
        public postMessage(message: (typeof messages)[number] & { id?: number }) {
          messages.push(message);
          if (message.type === "decode") {
            const position = { name: "position", array: TRIANGLE, itemSize: 3, stride: 3 };
            const geometry = { attributes: [position] };
            this.onmessage?.({ data: { type: "decode", id: message.id, geometry } });
          }
        }
        public terminate() {}
      },
    );
    const gltf = triangleGltf("compressed.bin");
    const { cache } = cacheWithAssets({
      "local-asset://folder/model.gltf": JSON.stringify({
        ...gltf,
        extensionsUsed: ["KHR_draco_mesh_compression"],
        extensionsRequired: ["KHR_draco_mesh_compression"],
        meshes: [
          {
            primitives: [
              {
                attributes: { POSITION: 0 },
                extensions: {
                  KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } },
                },
              },
            ],
          },
        ],
      })!,
      "local-asset://folder/compressed.bin": new Uint8Array(TRIANGLE.byteLength),
    });
    const error = vi.fn();
    // When
    const model = await cache.load("local-asset://folder/model.gltf", {}, error);
    // Then
    expect(error).not.toHaveBeenCalled();
    expect(fetched.filter((url) => !url.startsWith("blob:"))).toEqual([
      expect.stringMatching(/\/draco_wasm_wrapper\.js$/),
      "https://example.com/draco_decoder.wasm",
    ]);
    expect(messages[0]!.decoderConfig!.wasmBinary!.byteLength).toBe(3);
    expect((model!.children[0] as THREE.Mesh).geometry.getAttribute("position").count).toBe(3);
    cache.dispose();
  });

  it("reports missing dependencies and retries a failed model", async () => {
    // Given
    const assets: Record<string, string | Uint8Array> = {
      "local-asset://folder/model.gltf": JSON.stringify(triangleGltf("missing.bin"))!,
    };
    const { cache } = cacheWithAssets(assets);
    const error = vi.fn();
    // When
    const failed = await cache.load("local-asset://folder/model.gltf", {}, error);
    // Then
    expect(failed).toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      new Error("Missing asset: local-asset://folder/missing.bin"),
    );
    assets["local-asset://folder/missing.bin"] = new Uint8Array(TRIANGLE.buffer);
    expect(await cache.load("local-asset://folder/model.gltf", {}, vi.fn())).toBeDefined();
    cache.dispose();
  });

  it("loads OBJ materials and textures relative to the material library", async () => {
    // Given
    const textureUrls: string[] = [];
    let finishTexture!: () => void;
    vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation(function (
      this: THREE.TextureLoader,
      url,
    ) {
      textureUrls.push(this.manager.resolveURL(url));
      this.manager.itemStart(url);
      finishTexture = () => {
        this.manager.itemEnd(url);
      };
      return new THREE.Texture();
    });
    const { cache, fetchAsset } = cacheWithAssets({
      "local-asset://folder/models/triangle.obj":
        "mtllib ../materials/robot.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl painted\nf 1 2 3\n",
      "local-asset://folder/materials/robot.mtl":
        "newmtl painted\nKd 1 0 0\nmap_Kd -s 2 2 1 ../textures/red paint.png\n",
      "local-asset://folder/textures/red%20paint.png": new Uint8Array([1]),
    });
    const error = vi.fn();
    // When
    const loading = cache.load("local-asset://folder/models/triangle.obj", {}, error);
    let settled = false;
    void loading.then(() => {
      settled = true;
    });
    await vi.waitFor(() => {
      expect(finishTexture).toBeDefined();
    });
    // Then
    expect(settled).toBe(false);
    finishTexture();
    const model = await loading;
    expect(error).not.toHaveBeenCalled();
    const material = (model!.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(material.name).toBe("painted");
    expect(material.map).toBeDefined();
    expect(textureUrls).toEqual([expect.stringMatching(/^blob:/)]);
    expect(fetchAsset).toHaveBeenCalledWith("local-asset://folder/textures/red%20paint.png", {
      referenceUrl: "local-asset://folder/materials/robot.mtl",
    });
    cache.dispose();
  });

  it.each([false, true])(
    "loads COLLADA without mistaking surface identifiers for images (missing texture: %s)",
    async (missing) => {
      // Given
      vi.stubGlobal("DOMParser", new JSDOM().window.DOMParser);
      const { cache, fetchAsset } = cacheWithAssets({
        "local-asset://folder/model.dae": `<COLLADA version="1.4.1"><asset><up_axis>Z_UP</up_axis></asset><library_images><image id="paint"><init_from>textures/paint.png</init_from></image></library_images><library_effects><effect id="paint-effect"><profile_COMMON><newparam sid="surface"><surface type="2D"><init_from>paint</init_from></surface></newparam></profile_COMMON></effect></library_effects><library_visual_scenes><visual_scene id="Scene"/></library_visual_scenes><scene><instance_visual_scene url="#Scene"/></scene></COLLADA>`,
        ...(missing ? {} : { "local-asset://folder/textures/paint.png": new Uint8Array([1]) }),
      });
      const error = vi.fn();
      // When
      const model = await cache.load("local-asset://folder/model.dae", {}, error);
      // Then
      expect(model).toBeDefined();
      expect(error.mock.calls.map(([value]) => (value as Error).message)).toEqual(
        missing ? ['Failed to load COLLADA asset "local-asset://folder/textures/paint.png"'] : [],
      );
      expect(console.error).toHaveBeenCalledTimes(missing ? 1 : 0);
      vi.mocked(console.error).mockClear();
      expect(fetchAsset).toHaveBeenCalledTimes(2);
      cache.dispose();
    },
  );

  it.each(["library", "texture"])(
    "keeps OBJ geometry when its optional %s is missing",
    async (missing) => {
      // Given
      const assets: Record<string, string> = {
        "local-asset://folder/model.obj":
          "mtllib paint.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl paint\nf 1 2 3\n",
      };
      if (missing === "texture") {
        assets["local-asset://folder/paint.mtl"] = "newmtl paint\nKd 1 0 0\nmap_Kd absent.png\n";
      }
      const { cache } = cacheWithAssets(assets);
      const error = vi.fn();
      // When
      const model = await cache.load("local-asset://folder/model.obj", {}, error);
      // Then
      expect(model).toBeDefined();
      expect((model!.children[0] as THREE.Mesh).geometry.getAttribute("position").count).toBe(3);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(missing === "texture" ? "absent.png" : "paint.mtl"),
        }),
      );
      expect(model!.hasEmbeddedMaterials).toBe(missing === "texture");
      const cachedError = vi.fn();
      expect(await cache.load("local-asset://folder/model.obj", {}, cachedError)).toBe(model);
      expect(cachedError.mock.calls).toEqual(error.mock.calls);
      expect(console.error).toHaveBeenCalled();
      vi.mocked(console.error).mockClear();
      cache.dispose();
    },
  );

  it("retains embedded OBJ vertex colors without a material library", async () => {
    // Given
    const { cache } = cacheWithAssets({
      "local-asset://folder/colored.obj": "v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3\n",
    });
    const error = vi.fn();
    // When
    const model = await cache.load("local-asset://folder/colored.obj", {}, error);
    // Then
    expect(error).not.toHaveBeenCalled();
    expect(model!.hasEmbeddedMaterials).toBe(false);
    const mesh = model!.children[0] as THREE.Mesh;
    expect(mesh.geometry.getAttribute("color").count).toBe(3);
    expect((mesh.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    cache.dispose();
  });

  it("keeps glTF geometry when an image is missing", async () => {
    // Given
    vi.stubGlobal("self", globalThis);
    const json = {
      ...triangleGltf("positions.bin"),
      images: [{ uri: "absent.png" }],
      textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    };
    const { cache } = cacheWithAssets({
      "local-asset://folder/model.gltf": JSON.stringify(json)!,
      "local-asset://folder/positions.bin": new Uint8Array(TRIANGLE.buffer),
    });
    const error = vi.fn();
    // When
    const model = await cache.load("local-asset://folder/model.gltf", {}, error);
    // Then
    expect(model).toBeDefined();
    expect((model!.children[0] as THREE.Mesh).geometry.getAttribute("position").count).toBe(3);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining("absent.png") }),
    );
    expect(console.error).toHaveBeenCalled();
    vi.mocked(console.error).mockClear();
    cache.dispose();
  });

  it("converts TIFF textures to PNG", async () => {
    // Given: a 2x1 TIFF with an opaque red and a transparent blue pixel
    const pixels = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0]);
    const drawn: Uint8ClampedArray[] = [];
    vi.stubGlobal(
      "ImageData",
      class {
        public constructor(public data: Uint8ClampedArray) {}
      },
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        public getContext() {
          return { putImageData: (image: ImageData) => drawn.push(image.data) };
        }
        public async convertToBlob(options: ImageEncodeOptions) {
          return new Blob([new Uint8Array(drawn[0]!)], options);
        }
      },
    );
    // jsdom has no workers; decode in-process like the worker would.
    vi.stubGlobal(
      "Worker",
      class {
        public onmessage?: (event: { data: Blob | Error }) => void;
        public postMessage(data: Uint8Array) {
          decodeTiffToPng(data).then(
            (blob) => this.onmessage?.({ data: blob }),
            (error: unknown) => this.onmessage?.({ data: error as Error }),
          );
        }
        public terminate() {}
      },
    );
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const { cache } = cacheWithAssets({
      "package://robot/model.gltf": JSON.stringify({
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [] }],
        images: [{ uri: "textures/paint.tiff" }, { uri: "textures/broken.tif" }],
      })!,
      "package://robot/textures/paint.tiff": new Uint8Array(
        writeTiff(
          [{ width: 2, height: 1, bands: 4, sample: (x, _y, band) => pixels[x * 4 + band]! }],
          { epsg: 4326, x: 0, y: 0, pixelSize: 1 },
        ),
      ),
      "package://robot/textures/broken.tif": new Uint8Array([0x49, 0x49, 42, 0, 1]),
    });
    const error = vi.fn();
    // When
    const model = await cache.load("package://robot/model.gltf", {}, error);
    // Then
    expect(model).toBeDefined();
    expect(drawn).toEqual([new Uint8ClampedArray(pixels)]);
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: "image/png" }));
    expect(error.mock.calls.map(([value]) => (value as Error).message)).toEqual([
      'Failed to load GLTF asset "package://robot/textures/broken.tif"',
    ]);
    expect(console.error).toHaveBeenCalled();
    vi.mocked(console.error).mockClear();
    cache.dispose();
  });

  it("keeps reference URLs separate in the model cache", async () => {
    // Given
    const { cache, fetchAsset } = cacheWithAssets({ "package://robot/model.gltf": EMPTY_GLTF });
    // When
    await cache.load(
      "package://robot/model.gltf",
      { referenceUrl: "https://example.com/a/robot.urdf" },
      vi.fn(),
    );
    await cache.load(
      "package://robot/model.gltf",
      { referenceUrl: "https://example.com/b/robot.urdf" },
      vi.fn(),
    );
    // Then
    expect(fetchAsset).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("does not create object URLs after disposal during a fetch", async () => {
    // Given
    let finish!: (asset: { uri: string; data: Uint8Array }) => void;
    const create = vi.spyOn(URL, "createObjectURL");
    const cache = new ModelCache({
      edgeMaterial: new THREE.LineBasicMaterial(),
      upAxes: { ignoreColladaUpAxis: false, meshUpAxis: "z_up" },
      fetchAsset: async (uri) =>
        uri.endsWith("gltf")
          ? { uri, data: new TextEncoder().encode(JSON.stringify(triangleGltf("triangle.bin"))) }
          : await new Promise((resolve) => {
              finish = resolve;
            }),
    });
    const error = vi.fn();
    // When
    const loading = cache.load("local-asset://folder/model.gltf", {}, error);
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    cache.dispose();
    finish({ uri: "local-asset://folder/triangle.bin", data: new Uint8Array(TRIANGLE.buffer) });
    // Then
    expect(await loading).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it("caches one-shot blob: URLs by their cacheKey", async () => {
    // Given
    const obj = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
    const { cache, fetchAsset } = cacheWithAssets({ "blob:first": obj, "blob:second": obj });
    const error = vi.fn();
    const opts = { overrideMediaType: "model/obj", cacheKey: "data:same-content" };
    // When
    const first = await cache.load("blob:first", opts, error);
    const second = await cache.load("blob:second", opts, error);
    // Then
    expect(error).not.toHaveBeenCalled();
    expect(second).toBe(first);
    expect(fetchAsset).toHaveBeenCalledTimes(1);
    await expect(
      cache.load("blob:second", { overrideMediaType: "model/obj" }, error),
    ).rejects.toThrow("cacheKey");
    cache.dispose();
  });

  it("disposes cached meshes and their edge lines on dispose", async () => {
    // Given
    const { cache } = cacheWithAssets({
      "local-asset://folder/triangle.obj": "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
    });
    const model = await cache.load("local-asset://folder/triangle.obj", {}, vi.fn());
    const geometries: THREE.BufferGeometry[] = [];
    model!.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        geometries.push(child.geometry as THREE.BufferGeometry);
      }
    });
    expect(geometries).toHaveLength(2); // the mesh and its edges
    const disposed = geometries.map((geometry) => vi.spyOn(geometry, "dispose"));
    // When
    cache.dispose();
    // Then
    await vi.waitFor(() => {
      for (const spy of disposed) {
        expect(spy).toHaveBeenCalled();
      }
    });
  });
});
