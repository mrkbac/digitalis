/** @vitest-environment jsdom */
/* oxlint-disable @digitalis/license-header -- New fork files must not claim BMW copyright. */
// SPDX-License-Identifier: MPL-2.0

import { getGpuDevice, onGpuDeviceLost } from "./gpuDevice";

describe("getGpuDevice", () => {
  it("asks again after a failed device request, and shares the device it gets", async () => {
    const device = { lost: new Promise(() => {}) };
    const requestDevice = vi
      .fn()
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce(device);
    Object.defineProperty(navigator, "gpu", {
      value: {
        requestAdapter: async () => ({
          features: new Set(),
          limits: {
            maxStorageBufferBindingSize: 1,
            maxBufferSize: 1,
            maxTextureDimension2D: 16384,
          },
          requestDevice,
        }),
      },
      configurable: true,
    });

    await expect(getGpuDevice()).rejects.toThrow("busy");
    await expect(getGpuDevice()).resolves.toBe(device);
    await expect(getGpuDevice()).resolves.toBe(device);
    expect(requestDevice).toHaveBeenCalledTimes(2);
    expect(requestDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({
        requiredLimits: expect.objectContaining({ maxTextureDimension2D: 16384 }),
      }),
    );
  });
});

describe("onGpuDeviceLost", () => {
  const setup = () => {
    const { promise, resolve } = Promise.withResolvers<GPUDeviceLostInfo>();
    const waitForLoss = vi.spyOn(promise, "then");
    return { device: { lost: promise } as unknown as GPUDevice, lose: resolve, waitForLoss };
  };
  const info = { reason: "unknown", message: "reset" } as GPUDeviceLostInfo;

  it("tells who still listens, and who comes after the loss", async () => {
    const { device, lose } = setup();
    const [open, closed, late] = [vi.fn(), vi.fn(), vi.fn()];
    onGpuDeviceLost(device, open);
    onGpuDeviceLost(device, closed)();

    lose(info);
    await vi.waitFor(() => {
      expect(open).toHaveBeenCalledWith(info);
    });
    onGpuDeviceLost(device, late);

    expect(closed).not.toHaveBeenCalled();
    expect(late).toHaveBeenCalledWith(info);
  });

  it("keeps nobody who waits on the device itself, as three.js does", () => {
    const { device, waitForLoss } = setup();
    onGpuDeviceLost(device, vi.fn());

    void device.lost.then(vi.fn());

    expect(waitForLoss).toHaveBeenCalledTimes(1);
  });
});
