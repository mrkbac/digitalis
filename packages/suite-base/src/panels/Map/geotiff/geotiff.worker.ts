// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { abortSignalTransferHandler } from "@digitalis/suite-base/players/IterablePlayer/abortSignalTransferHandler";
import { proxiedFetch, setHttpProxyChannel } from "@digitalis/suite-base/util/httpProxy";

import { ByteReader } from "./ByteReader";
import { DecodePool } from "./DecodePool";
import { openTiff } from "./TiffFile";
import { TILE_SIZE, type TileInfo, TileRenderer } from "./TileRenderer";

Comlink.transferHandlers.set("abortsignal", abortSignalTransferHandler);

const MB = 1024 * 1024;
/** One core is left for the page. */
const DECODE_WORKERS = Math.min(4, Math.max(1, navigator.hardwareConcurrency - 1));
const isLowMemory = ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;

let renderer: TileRenderer | undefined;

export const service = {
  /** Read the header of the file. */
  async open(url: string, proxyChannel: MessagePort | undefined): Promise<TileInfo> {
    setHttpProxyChannel(proxyChannel);
    const request = async (init: RequestInit) => {
      // Browsers run requests for the same URL one after another when they may use the cache
      const response = await proxiedFetch(url, { ...init, cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Failed to load the GeoTIFF (HTTP ${response.status})`);
      }
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new Error("The server doesn't support HTTP range requests, which GeoTIFFs need");
      }
      return response;
    };
    const reader = new ByteReader(async (offset, length) => {
      const range = `bytes=${offset}-${offset + length - 1}`;
      return await (await request({ headers: { Range: range } })).arrayBuffer();
    });
    // geotiff's own fetch client, but through proxiedFetch so http:// files work on the https site
    const client = {
      url,
      request: async (init?: RequestInit) => {
        const response = await request(init ?? {});
        return {
          ok: response.ok,
          status: response.status,
          getHeader: (name: string) => response.headers.get(name) ?? undefined,
          getData: async () => await response.arrayBuffer(),
        };
      },
    };
    const pool = new DecodePool(DECODE_WORKERS);
    renderer = new TileRenderer(await openTiff(client, reader), {
      decode: async (job) => await pool.decode(job),
      concurrency: DECODE_WORKERS * 3,
      cacheBytes: (isLowMemory ? 64 : 128) * MB,
    });
    return renderer.info;
  },

  /** Draw a map tile. Returns undefined where the file has no pixels. */
  async renderTile(
    z: number,
    x: number,
    y: number,
    signal: AbortSignal,
  ): Promise<{ bitmap: ImageBitmap; isFinal: boolean } | undefined> {
    const tile = await renderer!.renderTile(z, x, y, signal);
    if (!tile) {
      return undefined;
    }
    const bitmap = await createImageBitmap(new ImageData(tile.rgba, TILE_SIZE, TILE_SIZE));
    return Comlink.transfer({ bitmap, isFinal: tile.isFinal }, [bitmap]);
  },
};

Comlink.expose(service);
