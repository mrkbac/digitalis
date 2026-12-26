// SPDX-License-Identifier: MPL-2.0

import {
  type LngLat,
  lngLatToUtm,
  lngLatToWebMercator,
  utmToLngLat,
  webMercatorToLngLat,
} from "../geo";

/** UTM coordinates lose their meaning far from the zone. */
const MAX_UTM_DEGREES = 40;

export type Crs = {
  isGeographic: boolean;
  toLngLat: (x: number, y: number) => LngLat;
  /** Returns undefined where the CRS doesn't apply. */
  fromLngLat: (point: LngLat) => readonly [x: number, y: number] | undefined;
};

/** Returns the converters for a file's CRS, or throws for unsupported CRSs. */
export function createCrs(epsg: number): Crs {
  if (epsg === 4326 || epsg === 4258 || epsg === 4269) {
    return { isGeographic: true, toLngLat: (x, y) => [x, y], fromLngLat: (point) => point };
  }
  if (epsg === 3857 || epsg === 900913 || epsg === 102100) {
    return {
      isGeographic: false,
      toLngLat: webMercatorToLngLat,
      fromLngLat: lngLatToWebMercator,
    };
  }
  if ((epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760)) {
    const zone = epsg % 100;
    const hemisphere = epsg >= 32701 ? "S" : "N";
    const center = zone * 6 - 183;
    return {
      isGeographic: false,
      toLngLat: (x, y) => utmToLngLat(x, y, zone, hemisphere),
      fromLngLat: ([lon, lat]) => {
        // Zones 1 and 60 continue on the other side of the antimeridian
        const near = lon - 360 * Math.round((lon - center) / 360);
        return Math.abs(near - center) > MAX_UTM_DEGREES
          ? undefined
          : lngLatToUtm([near, lat], zone, hemisphere);
      },
    };
  }
  throw new Error(
    `Unsupported coordinate system EPSG:${epsg}. Reproject to EPSG:4326, EPSG:3857, or UTM (e.g. with gdalwarp).`,
  );
}
