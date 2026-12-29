// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";
import { addProtocol } from "maplibre-gl";

import { ComlinkWrap } from "@digitalis/den/worker";
import { abortSignalTransferHandler } from "@digitalis/suite-base/players/IterablePlayer/abortSignalTransferHandler";
import { abortable } from "@digitalis/suite-base/util/abortable";
import { openHttpProxyChannel } from "@digitalis/suite-base/util/httpProxy";

import type { TileInfo } from "./geotiff/TileRenderer";

type GeoTiffService = (typeof import("./geotiff/geotiff.worker"))["service"];

/** A GeoTIFF that is drawn as map tiles. */
export type GeoTiffTiles = TileInfo & {
  /** Tile URL template for a MapLibre raster source. */
  tiles: string;
  /** Stop reading the file and free its memory. */
  dispose: () => void;
};

const PROTOCOL = "geotiff";
/** How soon tiles that aren't final are drawn again. */
const REFRESH_MS = 1000;
/** Tiles that are final keep the expiry date of the version before them unless they get their own. */
const NEVER = new Date("9999-01-01");

type OpenFile = {
  remote: Comlink.Remote<GeoTiffService>;
  /** Aborts when the worker stops, because its answers never arrive then. */
  stopped: AbortSignal;
};

/** Open files by id, the host of their tile URLs. */
const openFiles = new Map<string, OpenFile>();
let nextId = 0;

/** Let the map load tiles of open files. Repeating this has no effect. */
function registerProtocol(): void {
  Comlink.transferHandlers.set("abortsignal", abortSignalTransferHandler);
  addProtocol(PROTOCOL, async ({ url }, { signal }) => {
    const [id, z, x, y] = url.slice(`${PROTOCOL}://`.length).split("/");
    const file = openFiles.get(id!);
    // The map may still ask for tiles of a layer that was just removed
    const tile = file && (await renderTile(file, [Number(z), Number(x), Number(y)], signal));
    return {
      // An empty response is drawn as an empty tile
      data: tile?.bitmap ?? new ArrayBuffer(0),
      // MapLibre asks again for expired tiles, and shows the old ones until it has the new ones
      expires: tile?.isFinal === false ? new Date(Date.now() + REFRESH_MS) : NEVER,
    };
  });
}

async function renderTile(
  { remote, stopped }: OpenFile,
  [z, x, y]: [number, number, number],
  signal: AbortSignal,
) {
  const canceled = AbortSignal.any([signal, stopped]);
  canceled.throwIfAborted();
  const rendered = remote.renderTile(z, x, y, signal);
  try {
    return await abortable(rendered, canceled);
  } catch (error) {
    // Free the picture if it still arrives
    rendered.then(
      (tile) => tile?.bitmap.close(),
      () => {},
    );
    throw error;
  }
}

/** Open a GeoTIFF for drawing. Only its header is read; a worker reads the rest as needed. */
export async function loadGeoTiff(url: string, signal: AbortSignal): Promise<GeoTiffTiles> {
  signal.throwIfAborted();
  registerProtocol();
  const worker = new Worker(new URL("./geotiff/geotiff.worker", import.meta.url));
  const { remote, dispose } = ComlinkWrap<GeoTiffService>(worker);
  const stopped = new AbortController();
  worker.addEventListener("error", (event) => {
    stopped.abort(new Error(`GeoTIFF reader failed: ${event.message}`));
  });
  try {
    const channel = openHttpProxyChannel([url]);
    const opened = remote.open(
      new URL(url, document.baseURI).href,
      channel && Comlink.transfer(channel, [channel]),
    );
    const info = await abortable(opened, AbortSignal.any([signal, stopped.signal]));
    const id = String(nextId++);
    openFiles.set(id, { remote, stopped: stopped.signal });
    return {
      ...info,
      tiles: `${PROTOCOL}://${id}/{z}/{x}/{y}`,
      dispose: () => {
        openFiles.delete(id);
        stopped.abort();
        dispose();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
