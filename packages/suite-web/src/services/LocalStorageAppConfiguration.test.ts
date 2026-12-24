/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import LocalStorageAppConfiguration from "./LocalStorageAppConfiguration";

describe("LocalStorageAppConfiguration", () => {
  it("tells listeners about a change made in another tab", () => {
    const configuration = new LocalStorageAppConfiguration({ defaults: { timezone: "UTC" } });
    const listener = vi.fn();
    configuration.addChangeListener("timezone", listener);
    const changeElsewhere = (key: string, newValue: string | null) => {
      if (newValue == undefined) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, newValue);
      }
      window.dispatchEvent(
        new StorageEvent("storage", { key, newValue, storageArea: localStorage }),
      );
    };

    changeElsewhere("studio.app-configuration.timezone", '"Asia/Tokyo"');
    expect(listener).toHaveBeenLastCalledWith("Asia/Tokyo");
    changeElsewhere("studio.app-configuration.timezone", null);
    expect(listener).toHaveBeenLastCalledWith("UTC");
    changeElsewhere("timezone", '"Asia/Tokyo"');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
