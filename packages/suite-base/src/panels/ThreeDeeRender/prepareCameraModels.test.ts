// SPDX-License-Identifier: MPL-2.0

import type { CameraModelsMap } from "@digitalis/den/image/types";
import type { MessageEvent } from "@digitalis/suite";

import { prepareCameraModels } from "./prepareCameraModels";

const calibration = (distortion_model: string): MessageEvent => ({
  topic: "/CAM_FRONT/camera_info",
  schemaName: "sensor_msgs/CameraInfo",
  receiveTime: { sec: 0, nsec: 0 },
  sizeInBytes: 1,
  message: { width: 640, height: 480, distortion_model, D: [], K: [], R: [], P: [] },
});

function setup() {
  const loading = Promise.withResolvers<void>();
  const prepare = vi.fn((): Promise<void> | undefined => loading.promise);
  const models: CameraModelsMap = new Map([
    ["custom", { extensionId: "ext", modelBuilder: vi.fn(), prepare }],
  ]);
  return { loading, prepare, models };
}

describe("prepareCameraModels", () => {
  it("waits for the models that the messages need", async () => {
    const { loading, prepare, models } = setup();
    let isReady = false;

    const prepared = prepareCameraModels(
      [calibration("custom"), calibration("plumb_bob"), { ...calibration(""), message: undefined }],
      models,
    )!.then(() => {
      isReady = true;
    });

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ width: 640, height: 480 }));
    await Promise.resolve();
    expect(isReady).toBe(false);
    loading.resolve();
    await prepared;
    expect(isReady).toBe(true);
  });

  it("has nothing to wait for without messages, models, or once they are loaded", () => {
    const { prepare, models } = setup();
    expect(prepareCameraModels(undefined, models)).toBeUndefined();
    expect(prepareCameraModels([calibration("custom")], new Map())).toBeUndefined();
    prepare.mockReturnValue(undefined);
    expect(prepareCameraModels([calibration("custom")], models)).toBeUndefined();
  });
});
