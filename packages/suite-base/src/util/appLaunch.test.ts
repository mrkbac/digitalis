/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { useAppLaunch } from "./appLaunch";

describe("useAppLaunch", () => {
  it("keeps a launch's layout and the check to ask before it selects", () => {
    const canSelect = () => true;
    useAppLaunch.getState().launch(
      {
        ds: "remote-file",
        dsParams: { url: "https://example.com/example.mcap" },
        layoutUrl: "https://example.com/layout.json",
      },
      { canSelect },
    );
    const { url, canSelect: stored } = useAppLaunch.getState();
    expect(url?.searchParams.get("layoutUrl")).toBe("https://example.com/layout.json");
    expect(stored).toBe(canSelect);
  });
});
