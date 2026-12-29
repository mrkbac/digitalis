// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";

import { cloudiniMessageConverter, decodeCloudini, loadCloudini } from "./index";

// A synthetic 200-point helix (see cloud()) encoded by upstream Cloudini 1.4.1 at 1 mm resolution
// (wire format V06): x, y, z, intensity float32 at 0..12, ring uint16 at 16, 2 padding bytes.
const PAYLOAD = Uint8Array.from(
  atob(
    [
      "Q0xPVURJTklfVjA2CnZlcnNpb246IDYKd2lkdGg6IDIwMApoZWlnaHQ6IDEKcG9pbnRfc3RlcDogMjAKZW5jb2Rpbmdfb3B0",
      "OiBMT1NTWQpjb21wcmVzc2lvbl9vcHQ6IFpTVEQKZmllbGRzOgogIC0gbmFtZTogeAogICAgb2Zmc2V0OiAwCiAgICB0eXBl",
      "OiBGTE9BVDMyCiAgICByZXNvbHV0aW9uOiAwLjAwMQogIC0gbmFtZTogeQogICAgb2Zmc2V0OiA0CiAgICB0eXBlOiBGTE9B",
      "VDMyCiAgICByZXNvbHV0aW9uOiAwLjAwMQogIC0gbmFtZTogegogICAgb2Zmc2V0OiA4CiAgICB0eXBlOiBGTE9BVDMyCiAg",
      "ICByZXNvbHV0aW9uOiAwLjAxMDAwMDAwMQogIC0gbmFtZTogaW50ZW5zaXR5CiAgICBvZmZzZXQ6IDEyCiAgICB0eXBlOiBG",
      "TE9BVDMyCiAgICByZXNvbHV0aW9uOiAwLjAwMQogIC0gbmFtZTogcmluZwogICAgb2Zmc2V0OiAxNgogICAgdHlwZTogVUlO",
      "VDE2CiAgICByZXNvbHV0aW9uOiBudWxsCgDzAQAAKLUv/WCJApwAAFgBAz8B//v/ygHKAQIAYGIBaAFQBgCRTjJkYGJaWFRK",
      "SDw4LCYYEggFDRkfLTE/QUtTVVtfY2NnY2NjXV1TUUtBOzEpIRUNAQb7DvAHMDg+Rk5UWlpiYGZiZGJeXFZSTEQ+Mi4iGBAG",
      "BREZIy0zPUdLUVddYWFlY2dhY11bU1FHQTkxKRsXCQEKFCAkNDZCSE5UWlxiYmRkYmJeWlhOTEI8NCogGA4EBxMZJys3P0dL",
      "U1ldYWFlZWVjX19ZU09HPzktJx0TBwEOFCImNDhESFBWWGBgYmRkZGBeWlRQSkA8UAYAAecHChIgJjA4QEhQUlpcYmJiZmJg",
      "YlhYTk5COjYqIhYQBAcRGyMvNT1HTVFZXV9lYWdltwSOAVlTT0k/NzElHRUHAQwWICY0OEJKTlRcXGJiZGRkXmBaVk5KQjww",
      "LB4WDAQJEx0jMTc/R01VV19fZWNlZWNfX1dTTUc/Ny0lGxEJBAwaHiwyOkRKUFZcXGJiZmJkYFxaVk5IQDowKCASDAINESEl",
      "MTdDR09VWV9hY2NnY2NfXVdTS0c7Ny0hGw8HBg4YJCwyPkRMUHwAADABAwEFAgECAA9ADSIwBJwAAEABAX1/0A99fwMArZoU",
      "ADJJdkSNAABYAxoAAAABAQMPHgcBAG86JA==",
    ].join(""),
  ),
  (c) => c.charCodeAt(0),
);
// The same cloud in the V05 wire format, which many existing recordings use.
const PAYLOAD_V5 = Uint8Array.from(
  atob(
    [
      "Q0xPVURJTklfVjA1CnZlcnNpb246IDUKd2lkdGg6IDIwMApoZWlnaHQ6IDEKcG9pbnRfc3RlcDogMjAKZW5jb2Rpbmdfb3B0OiBM",
      "T1NTWQpjb21wcmVzc2lvbl9vcHQ6IFpTVEQKZmllbGRzOgogIC0gbmFtZTogeAogICAgb2Zmc2V0OiAwCiAgICB0eXBlOiBGTE9B",
      "VDMyCiAgICByZXNvbHV0aW9uOiAwLjAwMQogIC0gbmFtZTogeQogICAgb2Zmc2V0OiA0CiAgICB0eXBlOiBGTE9BVDMyCiAgICBy",
      "ZXNvbHV0aW9uOiAwLjAwMQogIC0gbmFtZTogegogICAgb2Zmc2V0OiA4CiAgICB0eXBlOiBGTE9BVDMyCiAgICByZXNvbHV0aW9u",
      "OiAwLjAxCiAgLSBuYW1lOiBpbnRlbnNpdHkKICAgIG9mZnNldDogMTIKICAgIHR5cGU6IEZMT0FUMzIKICAgIHJlc29sdXRpb246",
      "IDAuMDAxCiAgLSBuYW1lOiByaW5nCiAgICBvZmZzZXQ6IDE2CiAgICB0eXBlOiBVSU5UMTYKICAgIHJlc29sdXRpb246IG51bGwK",
      "AIgDAAAotS/9YNEDVBsAikmUDUPAWEnSAYz0DIAfsZ//cxOVZfekqSdyPhCTR8KhpNwAF/IwUNSGb0MQbFGUbBukKAResAVzMMxx",
      "RFh0hOQsQBLSUk0ExwDIAMYAAADgWYpi5Qkawx80lmdFpcI1ErWSa1n1ga/09uTb0IPCtzMPRu6OnBTu6rgU+UuyJeFva668Qwfh",
      "baIdecEulwwqb5YHvFsB8mphwOslU8qrpBXhraHpyR+cp/D3ZBOSvxGbHtwtOad8g/NM4NuOVyU/y5uDa13NkWsuuoRnR516wa5Q",
      "rZxAt/AQvcozqm7BNShdki+jQvhxnla+NT0huIPh3OSuyhnhj2gjkz+pDQXen4/yBtGm8GLJ5uStyobwxhhkWUahRVfTySs0Ed4j",
      "TUreLZkV3qvMu1UAr9aEvFMZEbxM2oq8OzQ2+Kvzlfw5bUX4U7G5yd0V5wR3Ps/nBXs7ek/yxzw2+CM6I9dy9AmeUamXPEO1cNet",
      "vEOz8AxLueTakDrBP9EY+WYeGnxDek1yB+Tu4C7KLcnfiw0N/rBsMV6w356Z8vLQzuBt0kzkpcp64I1ByBtDgBcrA8qrJYvhPaI9",
      "5Q1aB/6qzpM/H1sU7rjcjdzhcGbwrcvTkW8iHhX+j6Z4wThEAGKgKQEEjgjuVriufFt6R/ho3la+UF3gWpI2yTMvheEfmpUL6BZ+",
      "oVp5ltQvuEZUpVyzUxv4Uq/rBXsL8pbyDc8jgbsmx5S/E9sc/E3ZjPInZxheHNqcvFG0GHjDZEvymrGAl2tAXiwQeKMyMHmZaEh4",
      "Xwwjf7Hb4O/INuUF28VxLXI3xIXBN6xHI99YvCh8pP7kGlV/4FmePuUZjVbhDRrLFzSGZ0K1yrOuPuEalxbJN1IgfCvxwOSbmHcD",
      "dz2c1Qu2U+Nk5A/I9oS/+Ub0ruDbmrcid0huC+7yOBL5S9qS4G/NV3llXAIvFM0or1TmhLeMhrxcGd4yG16wK5VZyZuk+cBLY6D8",
      "tdkKf0ibktztcT+4Q3Ja8q3Na4FvRO8p38rLg2tpqiPXgtqEZ0EaJpfQGH6gsTzzKRaeZRXqBVtjKpL8ogbh13lY+Zbl/cDdDJcm",
      "d1eOB/5ybGDyN7X94DXxkLxCNCi8WbI3ecdkLPBuKch7xgFeMZmNvE6ZHrxGGpkX7PrsJH+wzQX+hjat3H0JAI0AAFgDGgAAAAEB",
      "Aw8eBwEAbzok",
    ].join(""),
  ),
  (c) => c.charCodeAt(0),
);
// An 8 x 64 scan (see scanPoint()) encoded by upstream Cloudini 1.6.0 with its lidar model (wire
// format V07): x, y, z float32 at 1 mm resolution. As V06 it would be more than twice as large.
const PAYLOAD_V7 = Uint8Array.from(
  atob(
    [
      "Q0xPVURJTklfVjA3CnZlcnNpb246IDcKd2lkdGg6IDY0CmhlaWdodDogOApwb2ludF9zdGVwOiAxMgplbmNvZGluZ19vcHQ6IExP",
      "U1NZCmNvbXByZXNzaW9uX29wdDogWlNURApmaWVsZHM6CiAgLSBuYW1lOiB4CiAgICBvZmZzZXQ6IDAKICAgIHR5cGU6IEZMT0FU",
      "MzIKICAgIHJlc29sdXRpb246IDAuMDAxCiAgLSBuYW1lOiB5CiAgICBvZmZzZXQ6IDQKICAgIHR5cGU6IEZMT0FUMzIKICAgIHJl",
      "c29sdXRpb246IDAuMDAxCiAgLSBuYW1lOiB6CiAgICBvZmZzZXQ6IDgKICAgIHR5cGU6IEZMT0FUMzIKICAgIHJlc29sdXRpb246",
      "IDAuMDAxCgAWAgAAKLUv/WCsAzAAAAIBQAAAAYQCACQEQAgMAAQGAQXd////fwHrovEPAeyV9QGF2/cPAZCJuAGlqPwPAZrneoeK",
      "/w8Bkrc9gYCAEAEBk7c9m+d6kYm4Ab0EBABSyQjqBmK2ZQ2U9AgAQksnK4BH6ZojBgARM0QGiIiIrAMSM1Do7r/BT10dMBJZ1oiM",
      "yMArpST7PnunlAPvb78pXSn/dd27r/+7dv3W9tv+fd8aOVBkPY6JkgCTHAM9aZCZU2gVBWGFFyqiWW4hNXmAn2uwSRpI/LIcEAQ3",
      "2ckObiDIcjyTSAVscg38ZEJirqFZ1IMXViiHVjmGvCQCeo7BJIkgumY9oAhyMqAUgDsgYIJhrNYDgwmAB/ZCPEBg5ksisJxbGhR+",
      "0d/AgIDyJjQNuCBkGljAqdxAxfGMjbnFhDc+odcGcxDY4EDfgOL0WjCx6oJfoC48r7RFzgFAGfYehwlc/MS7RdgDrYSgLxz5iieQ",
      "H76F6zRFK7Hxf22QhJGBieI8oNi+12LkDFwEACQDDQ0MDQ0KDQ0NDQ4QDQ0EDRAMDQ0ODQ4NDA0MDRAQDQ4MCg0KDgwKDQ0QDRAO",
      "CgwNDAopIMACG5J5H8yBXMPAQB7y4DQoFKADdsCJEuCQbQQLrr1HgUQS2FXgMQFNwabsyHAF2+riHd/IJQChl+mPKGDQPXIUuqEM",
      "kIKbYcWIdcDvCGqcbcTCWgIJAAAA",
    ].join(""),
  ),
  (c) => c.charCodeAt(0),
);
const POINTS = 200;
const STEP = 20;

function cloud(i: number) {
  const nan = i === 50;
  return {
    x: nan ? NaN : Math.fround(Math.cos(i * 0.1) * 5),
    y: nan ? NaN : Math.fround(Math.sin(i * 0.1) * 5),
    z: nan ? NaN : Math.fround(i * 0.01),
    intensity: Math.fround((i % 17) / 16),
    ring: i % 16,
  };
}

function scanPoint(row: number, column: number) {
  const azimuth = (2 * Math.PI * column) / 64;
  const elevation = (row - 4) * 0.03;
  const range = 10 + 3 * Math.sin(3 * azimuth);
  return [
    range * Math.cos(elevation) * Math.cos(azimuth),
    range * Math.cos(elevation) * Math.sin(azimuth),
    range * Math.sin(elevation),
  ] as const;
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    header: { stamp: { sec: 1, nsec: 2 }, frame_id: "lidar" },
    height: 1,
    width: POINTS,
    fields: [],
    is_bigendian: false,
    point_step: STEP,
    row_step: POINTS * STEP,
    compressed_data: PAYLOAD,
    is_dense: false,
    format: "cloudini",
    ...overrides,
  };
}

function convert(msg: ReturnType<typeof message>, emitAlert = vi.fn()) {
  return cloudiniMessageConverter.converter(msg, { topic: "/points" } as MessageEvent, undefined, {
    emitAlert,
  }) as { data: Uint8Array; row_step: number; header: unknown } | undefined;
}

describe("cloudini", () => {
  beforeAll(async () => {
    await loadCloudini();
  });

  it.each([
    ["V6", PAYLOAD],
    ["V5", PAYLOAD_V5],
  ])("decodes %s within half the resolution, integers and NaN exactly", (_version, payload) => {
    const data = decodeCloudini(payload, POINTS * STEP);
    const view = new DataView(data.buffer, data.byteOffset);
    const read = (i: number) => ({
      x: view.getFloat32(i * STEP, true),
      y: view.getFloat32(i * STEP + 4, true),
      z: view.getFloat32(i * STEP + 8, true),
      intensity: view.getFloat32(i * STEP + 12, true),
      ring: view.getUint16(i * STEP + 16, true),
      padding: view.getUint16(i * STEP + 18, true),
    });
    let maxXyzError = 0;
    let maxIntensityError = 0;
    for (let i = 0; i < POINTS; i++) {
      const expected = cloud(i);
      const actual = read(i);
      for (const k of ["x", "y", "z"] as const) {
        // A NaN error (a wrong NaN) propagates through Math.max and fails the check below
        const error = Number.isNaN(expected[k]) ? 0 : Math.abs(actual[k] - expected[k]);
        maxXyzError = Math.max(maxXyzError, error);
      }
      maxIntensityError = Math.max(
        maxIntensityError,
        Math.abs(actual.intensity - expected.intensity),
      );
      expect([actual.ring, actual.padding]).toEqual([expected.ring, 0]);
    }
    expect(maxXyzError).toBeLessThanOrEqual(0.0005 + 1e-6);
    expect(maxIntensityError).toBeLessThan(0.001);
    expect(read(50)).toMatchObject({ x: NaN, y: NaN, z: NaN });
  });

  it("decodes the lidar model of V7 within half the resolution", () => {
    const data = decodeCloudini(PAYLOAD_V7, 8 * 64 * 12);
    const xyz = new Float32Array(data.slice().buffer);
    const errors = Array.from(
      xyz,
      (value, i) => value - scanPoint(Math.floor(i / 192), Math.floor(i / 3) % 64)[i % 3]!,
    );
    const maxError = Math.max(...errors.map(Math.abs));
    expect(maxError).toBeLessThanOrEqual(0.0005 + 2e-6);
  });

  it("rejects a payload whose size does not match the message", () => {
    expect(() => decodeCloudini(PAYLOAD, POINTS * STEP - 1)).toThrow(/does not match/);
    expect(() => decodeCloudini(new Uint8Array([1, 2, 3]), 16)).toThrow();
    // 2^32 + 4000 would wrap to the real size 4000 in WASM's 32-bit arguments
    expect(() => decodeCloudini(PAYLOAD, 2 ** 32 + POINTS * STEP)).toThrow(/Invalid decoded size/);
    expect(() => decodeCloudini(PAYLOAD, -1)).toThrow(/Invalid decoded size/);
  });

  it.each([4, 5])("reads 00 as NaN and rejects the overlong 80 00 in V%i", (version) => {
    const points = 64;
    // Every x, y and z moves 1 m per point: the residual +1 is the byte 03
    const payload = (replaced: number[]) => {
      const residuals = new Array<number>(points * 3).fill(3);
      residuals.splice(30, 1, ...replaced);
      const field = (name: string, offset: number) =>
        `  - name: ${name}\n    offset: ${offset}\n    type: FLOAT32\n    resolution: 1\n`;
      const header =
        `CLOUDINI_V0${version}\nversion: ${version}\nwidth: ${points}\nheight: 1\npoint_step: 12\n` +
        `encoding_opt: LOSSY\ncompression_opt: NONE\nfields:\n${field("x", 0)}${field("y", 4)}${field("z", 8)}\0`;
      return new Uint8Array([
        ...new TextEncoder().encode(header),
        ...new Uint8Array(new Uint32Array([residuals.length]).buffer),
        ...residuals,
      ]);
    };
    const data = decodeCloudini(payload([0]), points * 12);
    const xyz = new Float32Array(data.slice().buffer);
    expect([...xyz.subarray(27, 36)]).toEqual([10, 10, 10, NaN, 11, 11, 1, 12, 12]);
    expect(() => decodeCloudini(payload([0x80, 0]), points * 12)).toThrow(/unexpected NaN marker/);
  });

  it("converts to PointCloud2 once per message", () => {
    const msg = message();
    const converted = convert(msg);
    expect(converted?.data.byteLength).toBe(POINTS * STEP);
    expect(converted?.row_step).toBe(POINTS * STEP);
    expect(converted?.header).toBe(msg.header);
    expect(converted).not.toHaveProperty("compressed_data");
    expect(convert(msg)).toBe(converted);
  });

  it("reports corrupt payloads instead of throwing", () => {
    const emitAlert = vi.fn();
    expect(convert(message({ compressed_data: new Uint8Array([1, 2, 3]) }), emitAlert)).toBe(
      undefined,
    );
    expect(emitAlert).toHaveBeenCalledWith(
      expect.objectContaining({ severity: "error", error: expect.any(Error) }),
      "cloudini-decode-/points",
    );
  });

  it("warns about other compression formats", () => {
    const emitAlert = vi.fn();
    expect(convert(message({ format: "draco" }), emitAlert)).toBeUndefined();
    expect(emitAlert).toHaveBeenCalledWith(
      expect.objectContaining({ severity: "warn" }),
      "cloudini-format-draco",
    );
  });

  it("stops waiting for a stalled download when aborted", async () => {
    vi.resetModules();
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>(() => {}));
    const fresh = await import("./index");
    const topics = [{ schemaName: fresh.CLOUDINI_SCHEMA }];
    const abort = new AbortController();
    const waiting = fresh.preloadCloudini(topics, abort.signal);
    abort.abort();
    await expect(waiting).resolves.toBeUndefined();
    // aborted before the call, e.g. the player closed while its source initialized
    await expect(fresh.preloadCloudini(topics, abort.signal)).resolves.toBeUndefined();
  }, 1000);
});
