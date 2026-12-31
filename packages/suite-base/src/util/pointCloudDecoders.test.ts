// SPDX-License-Identifier: MPL-2.0

import { pointSelection, pointsOf } from "@digitalis/message-path";
import { cloudiniMessageConverter } from "@digitalis/suite-base/util/cloudini";
import { dracoMessageConverters } from "@digitalis/suite-base/util/draco";

import { addPointCloudDecoders } from "./pointCloudDecoders";

const cloud = {
  width: 2,
  height: 1,
  point_step: 4,
  row_step: 8,
  is_bigendian: false,
  fields: [{ name: "z", offset: 0, datatype: 7, count: 1 }],
  data: new Uint8Array(new Float32Array([1, 3]).buffer),
};

describe("addPointCloudDecoders", () => {
  it("lets message paths read compressed clouds with the converter of their format", () => {
    const draco = vi.spyOn(dracoMessageConverters[0]!, "converter").mockReturnValue(cloud);
    const cloudini = vi
      .spyOn(cloudiniMessageConverter, "converter")
      .mockReturnValue({ ...cloud, width: 1 });
    addPointCloudDecoders();

    const count = (format: string) =>
      pointSelection(pointsOf({ format, data: new Uint8Array(1) }))?.length;
    expect(count("draco")).toBe(2);
    expect(count("cloudini")).toBe(1);
    expect(count("other")).toBeUndefined();
    expect(draco).toHaveBeenCalledTimes(1);
    expect(cloudini).toHaveBeenCalledTimes(1);
  });
});
