/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { reloadToLatestVersion } from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";

import { reloadOnMissingChunk } from "./reloadOnMissingChunk";

vi.mock("@digitalis/suite-base/hooks/useServiceWorkerUpdate", () => ({
  reloadToLatestVersion: vi.fn(),
}));

const URL = "https://app.example/1.0123456789abcdef.js";
const missing = Object.assign(new Error("Loading chunk 1 failed."), { request: URL });

describe("reloadOnMissingChunk", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(reloadToLatestVersion).mockReset();
  });

  it("passes on a chunk that loads", async () => {
    await expect(reloadOnMissingChunk(async () => "loaded")(1)).resolves.toBe("loaded");
    expect(reloadToLatestVersion).not.toHaveBeenCalled();
  });

  it("keeps the import pending while the page is about to reload", async () => {
    vi.mocked(reloadToLatestVersion).mockResolvedValue(true);
    const settled = vi.fn();
    reloadOnMissingChunk(async () => await Promise.reject(missing))(1).catch(settled);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(reloadToLatestVersion).toHaveBeenCalledWith(URL);
    expect(settled).not.toHaveBeenCalled();
    // the reload never came
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toHaveBeenCalledWith(missing);
  });

  it("fails right away when a reload can't help", async () => {
    vi.mocked(reloadToLatestVersion).mockResolvedValue(false);
    await expect(reloadOnMissingChunk(async () => await Promise.reject(missing))(1)).rejects.toBe(
      missing,
    );
  });
});
