/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { useCatalogUrl } from "./useCatalogUrl";

vi.mock("@digitalis/suite-base/util/httpProxy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/util/httpProxy")>()),
  proxiedFetch: vi.fn(),
}));

describe("useCatalogUrl", () => {
  it("loads a catalog that was opened offline once the browser is back online", async () => {
    vi.mocked(proxiedFetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useCatalogUrl("https://example.com/catalog.json"));
    await waitFor(() => {
      expect(result.current.error).toBeDefined();
    });

    vi.mocked(proxiedFetch).mockResolvedValueOnce(
      Response.json({ version: 1, name: "Drives", recordings: [] }),
    );
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(result.current.name).toBe("Drives");
    });
    expect(result.current.error).toBeUndefined();
  });
});
