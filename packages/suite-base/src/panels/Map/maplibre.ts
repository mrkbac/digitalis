// SPDX-License-Identifier: MPL-2.0

import {
  AJAXError,
  RasterTileSource,
  VectorTileSource,
  addProtocol,
  setWorkerUrl,
} from "maplibre-gl";
import type {
  ErrorEvent,
  Map,
  RequestTransformFunction,
  StyleSpecification,
  Tile,
} from "maplibre-gl";
import { EtagMismatch, PMTiles, Protocol } from "pmtiles";
import type { RangeResponse, Source } from "pmtiles";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { HttpError, isStorable, loadMapResource } from "./mapCache";

// Import MapLibre through this module so its global setup runs once for every panel using it.

// MapLibre locates its worker relative to its own module URL, which a bundle doesn't preserve.
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

/** pmtiles' FetchSource, but through proxiedFetch so http:// archives work on the https site. */
class ProxiedSource implements Source {
  readonly #url: string;

  public constructor(url: string) {
    this.#url = url;
  }

  public getKey(): string {
    return this.#url;
  }

  // ponytail: no 416 retry for archives under 16 KiB, which FetchSource handles
  public async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal,
    etag?: string,
  ): Promise<RangeResponse> {
    const response = await proxiedFetch(this.#url, {
      signal,
      headers: { range: `bytes=${offset}-${offset + length - 1}` },
    });
    const newEtag = response.headers.get("ETag") ?? undefined;
    if (
      etag != undefined &&
      newEtag != undefined &&
      !newEtag.startsWith("W/") &&
      newEtag !== etag
    ) {
      throw new EtagMismatch(`Archive changed on the server (ETag ${newEtag})`);
    }
    if (response.status >= 300) {
      throw new Error(`Bad response code: ${response.status}`);
    }
    const size = response.headers.get("Content-Length");
    // A 200 is fine only when the whole file fits in the requested range
    if (response.status === 200 && (size == undefined || Number(size) > length)) {
      throw new Error("The server ignored the byte range; it must support HTTP range requests");
    }
    return {
      data: await response.arrayBuffer(),
      etag: newEtag,
      cacheControl: response.headers.get("Cache-Control") ?? undefined,
      expires: response.headers.get("Expires") ?? undefined,
    };
  }
}

// pmtiles://https://host/archive.pmtiles works as a raster, elevation, or style source URL.
const pmtiles = new Protocol();
// Same URL shapes pmtiles' handler parses: "pmtiles://<archive>" or ".../<z>/<x>/<y>"
const PMTILES_TILE = /pmtiles:\/\/(.+)\/(\d+)\/(\d+)\/(\d+)/;
addProtocol("pmtiles", async (params, abortController) => {
  const archive =
    params.type === "json"
      ? params.url.slice("pmtiles://".length)
      : PMTILES_TILE.exec(params.url)?.[1];
  if (archive != undefined && needsHttpProxy(archive) && pmtiles.get(archive) == undefined) {
    pmtiles.add(new PMTiles(new ProxiedSource(archive)));
  }
  return await pmtiles.tile(params, abortController);
});

// addProtocol can't take over http(s)://, so transformRequest renames those URLs to this scheme. Its
// handler keeps what the map loads for offline use (mapCache.ts), and fetches http:// URLs through
// the proxy extension, which an https page can't load itself (mixed content). Requests from
// MapLibre's workers come back to this thread for unknown schemes.
const MAP_PREFIX = "digitalis-map://";
/** Documents that name other URLs: always asked for again, so they are current */
const DOCUMENT_PREFIX = "digitalis-map-doc://";

for (const prefix of [MAP_PREFIX, DOCUMENT_PREFIX]) {
  addProtocol(prefix.slice(0, prefix.indexOf(":")), async (params, abortController) => {
    const url = params.url.slice(prefix.length);
    try {
      const resource = await loadMapResource(url, {
        revalidate: prefix === DOCUMENT_PREFIX,
        method: params.method,
        headers: params.headers as HeadersInit | undefined,
        credentials: params.credentials,
        signal: abortController.signal,
      });
      const text = () => new TextDecoder().decode(resource.data);
      return {
        ...resource,
        data:
          params.type === "json"
            ? (JSON.parse(text()) as object)
            : params.type === "string"
              ? text()
              : resource.data,
      };
    } catch (error) {
      if (error instanceof HttpError) {
        throw new AJAXError(error.status, error.statusText, url, new Blob());
      }
      throw error;
    }
  });
}

/** Pass as MapOptions.transformRequest: saves what the map loads and proxies http:// sources. */
export const transformRequest: RequestTransformFunction = (url, resourceType) => {
  if (!isStorable(url) && !needsHttpProxy(url)) {
    return undefined;
  }
  const isDocument =
    resourceType === "Style" || resourceType === "Source" || resourceType === "SpriteJSON";
  return { url: (isDocument ? DOCUMENT_PREFIX : MAP_PREFIX) + url };
};

/**
 * Keep a map useful through a lost connection: areas without a saved tile show a saved lower zoom
 * level, and what failed loads again once the connection is back. Returns a function that stops it.
 */
export function followConnection(
  map: Map,
  onChange?: (state: "incomplete" | "online") => void,
): () => void {
  // Tiles that failed by source; none when the source's own description failed
  const failed = new globalThis.Map<string, Tile["tileID"]["canonical"][]>();
  let hasSpriteFailed = false;
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  const onError = (event: ErrorEvent & { sourceId?: string; tile?: Tile }) => {
    const { sourceId, tile, error } = event;
    // The server answered: loading again wouldn't help
    if (error instanceof AJAXError && error.status > 0) {
      return;
    }
    if (sourceId == undefined) {
      // MapLibre doesn't say what failed; besides sources, only a style's icons load like this
      hasSpriteFailed = true;
      return;
    }
    const tiles = failed.get(sourceId) ?? [];
    if (tile) {
      tiles.push(tile.tileID.canonical);
    }
    failed.set(sourceId, tiles);
    if (!navigator.onLine) {
      onChange?.("incomplete");
    }
    // MapLibre looks for a lower zoom level in place of a failed tile only when the map updates,
    // and has no method for just that; setting the same limit updates it
    updateTimer ??= setTimeout(() => {
      updateTimer = undefined;
      map.setMaxZoom(map.getMaxZoom());
    }, 50);
  };
  const onOnline = () => {
    for (const [sourceId, tiles] of failed) {
      const source = map.getSource(sourceId);
      const isVector = source instanceof VectorTileSource;
      if (tiles.length > 0 && source) {
        // Without the list, MapLibre never finishes loading failed vector tiles again; with it, it
        // would draw raster tiles before they have a texture
        map.refreshTiles(sourceId, isVector ? tiles : undefined);
      } else if ((isVector || source instanceof RasterTileSource) && source.url) {
        source.setUrl(source.url);
      }
    }
    failed.clear();
    // Undefined while a new style loads, which then loads its own icons
    const style = map.getStyle() as StyleSpecification | undefined;
    if (hasSpriteFailed && style?.sprite != undefined) {
      map.style.setSprite(style.sprite);
    }
    hasSpriteFailed = false;
    onChange?.("online");
  };
  map.on("error", onError);
  window.addEventListener("online", onOnline);
  return () => {
    clearTimeout(updateTimer);
    map.off("error", onError);
    window.removeEventListener("online", onOnline);
  };
}

export { Map } from "maplibre-gl";
