// SPDX-License-Identifier: MPL-2.0

import {
  LocalPlane,
  bearingDegrees,
  distanceMeters,
  ellipseRing,
  formatArea,
  formatDistance,
  lngLatToUtm,
  pathLengthMeters,
  plusCode,
  polygonAreaSquareMeters,
  surfaceProfile,
  utmToLngLat,
  webMercatorToLngLat,
} from "./geo";

describe("LocalPlane", () => {
  it("is exact on the ellipsoid and undoes itself", () => {
    const plane = new LocalPlane([8.25, 47.5]);
    // Lengths of a degree at 47.5° on WGS 84: 111,184.4 m of latitude, 75,335.6 m of longitude
    const [east, north] = plane.fromLngLat([8.26, 47.51]);
    expect(east).toBeCloseTo(753.36 * (Math.cos(0.8292036) / Math.cos(0.8290314)), 0);
    expect(north).toBeCloseTo(1111.84, 0);
    for (const point of [
      { x: 0, y: 0 },
      { x: 1000, y: -2000 },
      { x: -30_000, y: 40_000 },
    ]) {
      const back = plane.fromLngLat(plane.toLngLat(point.x, point.y));
      expect(back[0]).toBeCloseTo(point.x, 3);
      expect(back[1]).toBeCloseTo(point.y, 3);
    }
  });
});

describe("geo", () => {
  it("measures distance and path length", () => {
    // One degree of latitude on the mean-radius sphere.
    expect(distanceMeters([0, 0], [0, 1])).toBeCloseTo(111_195, -1);
    expect(
      pathLengthMeters([
        [0, 0],
        [0, 1],
        [0, 2],
      ]),
    ).toBeCloseTo(2 * 111_195, -1);
  });

  it("computes bearings clockwise from north", () => {
    expect(bearingDegrees([0, 0], [0, 1])).toBeCloseTo(0);
    expect(bearingDegrees([0, 0], [1, 0])).toBeCloseTo(90);
    expect(bearingDegrees([0, 0], [-1, 0])).toBeCloseTo(270);
  });

  it("computes spherical polygon area", () => {
    const area = polygonAreaSquareMeters([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]);
    expect(area / 1e6).toBeCloseTo(12_363.7, 0);
  });

  it("builds a closed ellipse ring with the requested radii", () => {
    const ring = ellipseRing([10, 50], [10, 5], 0, 4);
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    expect(distanceMeters([10, 50], ring[0]!)).toBeCloseTo(10, 1); // east, major axis
    expect(distanceMeters([10, 50], ring[1]!)).toBeCloseTo(5, 1); // north, minor axis
  });

  it("inverts Web Mercator and UTM", () => {
    const [lon, lat] = webMercatorToLngLat(1113194.9, 1118889.97);
    expect(lon).toBeCloseTo(10, 4);
    expect(lat).toBeCloseTo(10, 4);

    expect(utmToLngLat(500_000, 0, 32, "N")).toEqual([9, 0]);
    // On the central meridian, northing is the scaled meridian arc (5540847 m at 50°N).
    const [mLon, mLat] = utmToLngLat(500_000, 5_540_847.04 * 0.9996, 33, "N");
    expect(mLon).toBeCloseTo(15, 6);
    expect(mLat).toBeCloseTo(50, 3);
    // Southern hemisphere uses a 10,000 km false northing.
    expect(utmToLngLat(500_000, 10_000_000, 33, "S")[1]).toBeCloseTo(0, 9);
  });

  it("formats values per unit system", () => {
    expect(formatDistance(12.345, "metric")).toBe("12.35 m");
    expect(formatDistance(2500, "metric")).toBe("2.500 km");
    expect(formatDistance(1852, "nautical")).toBe("1.00 nmi");
    expect(formatArea(20_000, "metric")).toBe("2.000 ha");
    expect(formatArea(4046.8564224, "imperial")).toBe("1.000 ac");
  });

  it("profiles a path over terrain", () => {
    // A 1 km path climbing 100 m linearly, then a flat leg back.
    const path: [number, number][] = [
      [0, 0],
      [0, 0.0089932],
      [0, 0],
    ];
    const profile = surfaceProfile(path, ([, lat]) => (lat / 0.0089932) * 100);
    expect(profile!.climbMeters).toBeCloseTo(100, 6);
    expect(profile!.descentMeters).toBeCloseTo(100, 6);
    expect(profile!.surfaceMeters).toBeCloseTo(2 * Math.hypot(1000, 100), -1);
    expect(surfaceProfile(path, () => undefined)).toBeUndefined();
  });

  // From the Open Location Code project's encoding test data
  it.each<[number, number, string]>([
    [20.3701125, 2.782234375, "7FG49QCJ+2VX"],
    [20.3701135, 2.78223535156, "7FG49QCJ+2VX"],
  ])("encodes %d, %d as plus code %s", (lat, lon, code) => {
    expect(plusCode([lon, lat])).toBe(code);
  });

  it.each<[number, number, string]>([
    [47.0000625, 8.0000625, "8FVC2222+22"],
    [-41.2730625, 174.7859375, "4VCPPQGP+Q9"],
  ])("starts the plus code of %d, %d with its 10-digit code %s", (lat, lon, code) => {
    expect(plusCode([lon, lat]).slice(0, -1)).toBe(code);
  });

  it("keeps plus codes valid at the poles and across the date line", () => {
    expect(plusCode([0, 90])).toMatch(/^CFX2X2X2\+X2/);
    expect(plusCode([181, 10])).toBe(plusCode([-179, 10]));
  });

  // Reference values from PROJ
  it.each<[number, "N" | "S", number, number, number, number]>([
    [32, "N", 11.575, 48.137, 691567.3264, 5334734.3305],
    [56, "S", 151.215, -33.857, 334873.1988, 6252266.0918],
  ])("converts to UTM zone %d%s and back", (zone, hemisphere, lon, lat, easting, northing) => {
    const [x, y] = lngLatToUtm([lon, lat], zone, hemisphere);
    expect(x).toBeCloseTo(easting, 2);
    expect(y).toBeCloseTo(northing, 2);
    const [backLon, backLat] = utmToLngLat(x, y, zone, hemisphere);
    expect(backLon).toBeCloseTo(lon, 8);
    expect(backLat).toBeCloseTo(lat, 8);
  });
});
