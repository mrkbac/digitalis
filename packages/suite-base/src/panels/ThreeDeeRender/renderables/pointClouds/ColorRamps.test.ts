// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makePose } from "../../transforms";
import { type ColorRamp, createColorRamp, joinRanges, valueRangeOf } from "./ColorRamps";
import { DecayPointRing, type RingStyle } from "./DecayPointRing";

const STYLE: RingStyle = {
  shape: "point",
  square: false,
  pointSize: 2,
  cubeSize: 1,
  outline: false,
  transparent: false,
  encoding: "linear",
};

/** From black to white, so that a color tells the value */
const gray = (ends: { minValue?: number; maxValue?: number } = {}): ColorRamp =>
  createColorRamp({
    colorMode: "gradient",
    gradient: ["#000000ff", "#ffffffff"],
    flatColor: "",
    colorMap: "turbo",
    explicitAlpha: 1,
    ...ends,
  })!;

type Shown = { key: string; ramp?: ColorRamp };

function setup() {
  const ring = new DecayPointRing("/points", STYLE, { maxEntries: 8, maxPoints: 1000 });
  const show = ({ key, ramp }: Shown) => {
    ring.setColoring({ key, ramp, needsSource: true, colorsOf: () => undefined });
  };
  const push = (time: number, values: number[]) => {
    const floats = Float32Array.from(values);
    ring.push(
      {
        recordId: `${time}`,
        receiveTime: BigInt(time),
        messageTime: BigInt(time),
        frameId: "lidar",
        pose: makePose(),
        range: valueRangeOf(floats, { isIntensity: false }),
      },
      new Float32Array(values.length * 3),
      new Uint8Array(floats.buffer),
    );
  };
  /** The red of each point, by scan */
  const reds = (counts: number[]) => {
    const colors = ring.points().drawnColors();
    let at = 0;
    return counts.map((count) => Array.from({ length: count }, () => colors[at++ * 4]));
  };
  return { ring, show, push, reds };
}

describe("ColorRamps", () => {
  it("colors all scans over one automatic range, which follows them", () => {
    const { ring, show, push, reds } = setup();
    show({ key: "a", ramp: gray() });
    push(1, [0, 50]);
    push(2, [50, 100]);
    expect(ring.updateRamp(undefined)).toMatchObject({ min: 0, max: 100 });
    expect(reds([2, 2])).toEqual([
      [0, 128],
      [128, 255],
    ]);

    expect(ring.updateRamp({ min: 0, max: 200 })).toMatchObject({ min: 0, max: 200 });
    expect(reds([2, 2])).toEqual([
      [0, 64],
      [64, 128],
    ]);

    ring.expire(2n);
    expect(ring.updateRamp(undefined)).toMatchObject({ min: 50, max: 100 });
  });

  it("needs no new colors for another ramp or range", () => {
    const { ring, show, push, reds } = setup();
    show({ key: "a", ramp: gray() });
    push(1, [0, 100, NaN, Infinity, -Infinity]);
    show({ key: "a", ramp: gray({ minValue: -100, maxValue: 100 }) });
    ring.updateRamp(undefined);
    expect(ring.colorsPending()).toBe(false);
    expect(ring.needsSources()).toBe(false);
    expect(reds([5])).toEqual([[128, 255, 0, 255, 0]]);
  });

  it("keeps the look of scans whose new values aren't known, also after two changes", () => {
    const { ring, show, push, reds } = setup();
    show({ key: "a", ramp: gray() });
    push(1, [0, 50, 100]);
    ring.updateRamp(undefined);
    show({ key: "b", ramp: gray({ minValue: 0, maxValue: 1 }) });
    push(2, [0.5]);
    ring.updateRamp(undefined);
    expect(reds([3, 1])).toEqual([[0, 128, 255], [128]]);

    show({ key: "c", ramp: gray({ minValue: 0, maxValue: 9000 }) });
    ring.updateRamp(undefined);
    expect(reds([3, 1])).toEqual([[0, 128, 255], [128]]);

    show({ key: "b", ramp: gray({ minValue: 0, maxValue: 2 }) });
    ring.updateRamp(undefined);
    expect(reds([3, 1])).toEqual([[0, 128, 255], [64]]);
  });

  it("converts the colors of old values with the others", () => {
    const { ring, show, push, reds } = setup();
    show({ key: "a", ramp: gray() });
    push(1, [0, 50, 100]);
    ring.updateRamp(undefined);
    ring.setStyle({ ...STYLE, encoding: "srgb" }, { preserveColors: true });
    show({ key: "rgb" });
    expect(reds([3])).toEqual([[0, 188, 255]]); // sRGB of 128
    ring.setStyle(STYLE, { preserveColors: true });
    show({ key: "b", ramp: gray() });
    expect(reds([3])).toEqual([[0, 128, 255]]);
  });

  it.each([["before"], ["after"]])("finishes the colors of scans %s they were drawn", (when) => {
    for (const finish of ["recolor", "hide"]) {
      const { ring, show, push, reds } = setup();
      show({ key: "a", ramp: gray() });
      push(1, [0, 100]);
      push(2, [50, 60]);
      push(3, [70, 80]);
      if (when === "after") {
        ring.updateRamp(undefined);
      }
      if (finish === "recolor") {
        ring.recolor(() => {});
      } else {
        ring.updateCameraFallback({ hide: true });
        ring.updateCameraFallback({ hide: false });
      }
      show({ key: "camera" });
      expect(reds([2, 2, 2])).toEqual([
        [0, 255],
        [128, 153],
        [179, 204],
      ]);
    }
  });

  it("joins typical ranges with full ones", () => {
    expect(
      joinRanges([
        { min: 0, max: 900, typical: [1, 90] },
        { min: 5, max: 95 },
      ]),
    ).toEqual({ min: 0, max: 900, typical: [1, 95] });
    expect(joinRanges([])).toEqual({ min: Infinity, max: -Infinity, typical: undefined });
  });
});
