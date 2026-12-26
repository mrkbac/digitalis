// SPDX-License-Identifier: MPL-2.0

import { addProtocol } from "maplibre-gl";

import { ComlinkWrap } from "@digitalis/den/worker";

import { loadGeoTiff } from "./geotiff";

vi.mock("maplibre-gl", () => ({ addProtocol: vi.fn() }));
vi.mock("@digitalis/den/worker", () => ({ ComlinkWrap: vi.fn() }));

const URL = "https://example.com/photo.tif";

type Tile = { bitmap: { close: () => void }; isFinal: boolean };

/** Open a file whose worker answers tile requests with `renderTile`. */
async function openFile(renderTile: () => Promise<Tile | undefined>) {
  const worker = new EventTarget();
  vi.stubGlobal("Worker", function createWorker() {
    return worker;
  });
  vi.stubGlobal("document", { baseURI: "https://example.com/" });
  const remote = {
    open: async () => ({ bounds: [0, 0, 1, 1], maxZoom: 3 }),
    renderTile: vi.fn(renderTile),
  };
  vi.mocked(ComlinkWrap).mockReturnValue({ remote, dispose: vi.fn() } as never);
  const file = await loadGeoTiff(URL, new AbortController().signal);
  const load = vi.mocked(addProtocol).mock.lastCall![1];
  const url = file.tiles.replace("{z}/{x}/{y}", "3/1/2");
  const requestTile = async (controller = new AbortController()) => await load({ url }, controller);
  return { file, worker, remote, requestTile };
}

const pending = async () => await new Promise<never>(() => {});

describe("loadGeoTiff", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets the map refresh tiles until they are final", async () => {
    let isFinal = false;
    const bitmap = { close: vi.fn() };
    const { requestTile } = await openFile(async () => ({ bitmap, isFinal }));
    const first = await requestTile();
    expect(Number(first.expires) - Date.now()).toBeLessThanOrEqual(1000);
    isFinal = true;
    const second = await requestTile();
    expect(second.data).toBe(bitmap);
    // Without a date, MapLibre would keep the one of the first version
    expect(Number(second.expires) - Date.now()).toBeGreaterThan(1e12);
  });

  it("ends waiting requests when the file is closed", async () => {
    const { file, requestTile } = await openFile(pending);
    const request = requestTile();
    file.dispose();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect((await requestTile()).data).toEqual(new ArrayBuffer(0));
  });

  it("ends waiting and later requests when the worker crashes", async () => {
    const { worker, requestTile } = await openFile(pending);
    const request = requestTile();
    worker.dispatchEvent(Object.assign(new Event("error"), { message: "out of memory" }));
    await expect(request).rejects.toThrow("out of memory");
    await expect(requestTile()).rejects.toThrow("out of memory");
  });

  it("frees a picture that arrives after the request was canceled", async () => {
    const { promise, resolve } = Promise.withResolvers<Tile>();
    const { requestTile } = await openFile(async () => await promise);
    const controller = new AbortController();
    const request = requestTile(controller);
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    const close = vi.fn();
    resolve({ bitmap: { close }, isFinal: true });
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalled();
    });
  });
});
