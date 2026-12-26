// SPDX-License-Identifier: MPL-2.0

import { createCrs } from "./crs";

describe("createCrs", () => {
  it("places coordinates of the supported systems", () => {
    expect(createCrs(4326).toLngLat(11.5, 48)).toEqual([11.5, 48]);
    const [lon, lat] = createCrs(3857).toLngLat(20037508.342789244, 0);
    expect([lon, lat]).toEqual([expect.closeTo(180, 9), expect.closeTo(0, 9)]);
    expect(createCrs(32632).toLngLat(500_000, 0)).toEqual([9, 0]);
    expect(createCrs(32756).toLngLat(500_000, 10_000_000)[0]).toBe(153);
  });

  it("continues UTM zones across the antimeridian, but not around the world", () => {
    const crs = createCrs(32660); // center: 177 degrees east
    const [x] = crs.fromLngLat([-179, 0])!;
    expect(x).toBeGreaterThan(900_000);
    expect(crs.fromLngLat([0, 0])).toBeUndefined();
  });

  it("says what to do about other systems", () => {
    expect(() => createCrs(2154)).toThrow(/EPSG:2154.*gdalwarp/);
  });
});
