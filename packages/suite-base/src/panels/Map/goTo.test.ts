// SPDX-License-Identifier: MPL-2.0

import { parsePosition } from "./goTo";

describe("parsePosition", () => {
  it.each<[string, number, number]>([
    ["47.3769, 8.5417", 47.3769, 8.5417],
    ["  -33.8568 151.2153 ", -33.8568, 151.2153],
    ["−33.8568;151.2153", -33.8568, 151.2153],
    ["47,3769 8,5417", 47.3769, 8.5417],
    ["47,3769, 8,5417", 47.3769, 8.5417],
    ["47, 8", 47, 8],
    ["47.3769° N, 8.5417° E", 47.3769, 8.5417],
    ["N 47.5 E 8.25", 47.5, 8.25],
    ["8.25E 47.5N", 47.5, 8.25],
    ["33.5 S 70.25 W", -33.5, -70.25],
    [`47°30'36"N 8°15'00.0"E`, 47.51, 8.25],
    ["47° 30.6′ N, 8° 15′ W", 47.51, -8.25],
    [`47°30'36"N8°15'0"E`, 47.51, 8.25],
    ["geo:47.5,8.25;u=35", 47.5, 8.25],
    ["geo:0,0?q=47.5,8.25", 47.5, 8.25],
    ["geo:0,0?z=15&q=47.5,8.25(Main+Station)", 47.5, 8.25],
    ["geo:47.5,8.25?q=Main+Station", 47.5, 8.25],
    ["https://maps.google.com/?q=47.5+8.25", 47.5, 8.25],
    ["https://maps.google.com/?q=47+8", 47, 8],
    [
      "https://www.google.com/maps/search/?api=1&query=20.3701125%2C2.7822344",
      20.3701125,
      2.7822344,
    ],
    ["https://www.google.com/maps/@47.5,8.25,15z", 47.5, 8.25],
    ["https://www.google.com/maps/place/X/@47,8,15z/data=!3m1!8m2!3d47.5!4d8.25", 47.5, 8.25],
  ])("reads %s", (text, lat, lon) => {
    const { position } = parsePosition(text);
    expect(position?.[1]).toBeCloseTo(lat, 9);
    expect(position?.[0]).toBeCloseTo(lon, 9);
  });

  // Centers from the Open Location Code project's decoding test data
  it.each<[string, number, number]>([
    ["7FG49QCJ+2V", 20.3700625, 2.7821875],
    ["7fg49qcj+2vx", 20.3701125, 2.782234375],
    ["7FG49Q00+", 20.375, 2.775],
    ["7FG49QCJ+2V Somewhere", 20.3700625, 2.7821875],
    ["https://maps.google.com/?q=7FG49QCJ+2V", 20.3700625, 2.7821875],
    ["https://maps.google.com/?q=7FG49QCJ%2B2V", 20.3700625, 2.7821875],
    ["https://maps.google.com/?q=7FG49QCJ+2V+Some+Town", 20.3700625, 2.7821875],
    ["geo:0,0?q=7FG49QCJ+2V", 20.3700625, 2.7821875],
  ])("reads plus code %s", (text, lat, lon) => {
    const { position } = parsePosition(text);
    expect(position?.[1]).toBeCloseTo(lat, 9);
    expect(position?.[0]).toBeCloseTo(lon, 9);
  });

  it.each([
    ["9QCJ+2V Somewhere", "shortPlusCode"],
    ["8FVC9G8F+6", "unreadable"],
    ["7FG40000+2V", "unreadable"],
    ["geo:0,0?q=Main+Station", "unreadable"],
    ["8.5417", "unreadable"],
    ["Zurich", "unreadable"],
    ["47 N 8 N", "unreadable"],
    ["47 N 8", "unreadable"],
    ["-47 N 8 E", "unreadable"],
    [`47°75'00"N 8°15'00"E`, "unreadable"],
    ["1.2.3, 4", "unreadable"],
    ["https://example.com/", "unreadable"],
    ["151.2153, -33.8568", "outOfRange"],
    ["47, 181", "outOfRange"],
  ])("explains why it can't read %s", (text, error) => {
    expect(parsePosition(text)).toEqual({ error });
  });

  it.each([
    ["spaces", `47${" ".repeat(200_000)}x`],
    ["digits", `${"4".repeat(200_000)}x`],
  ])("gives up on a long paste of %s at once", (_name, text) => {
    expect(parsePosition(text)).toEqual({ error: "unreadable" });
  });
});
