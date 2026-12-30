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

  it("posts the recordings to search in, and puts a search in all into the URL", async () => {
    vi.mocked(proxiedFetch).mockResolvedValueOnce(
      Response.json({ version: 1, recordings: [], search: { url: "search" } }),
    );
    const { result } = renderHook(() => useCatalogUrl("https://example.com/catalog.json"));
    await waitFor(() => {
      expect(result.current.searchMoments).toBeDefined();
    });
    const { signal } = new AbortController();
    vi.mocked(proxiedFetch).mockImplementation(async () => Response.json({ hits: [] }));

    await result.current.searchMoments!("a bus", signal);
    expect(proxiedFetch).toHaveBeenLastCalledWith("https://example.com/search?q=a+bus", { signal });

    await result.current.searchMoments!("a bus", signal, ["scene-0061"]);
    const [url, init] = vi.mocked(proxiedFetch).mock.lastCall!;
    expect([url, init?.method]).toEqual(["https://example.com/search", "POST"]);
    expect(JSON.parse(init?.body as string)).toEqual({ q: "a bus", recordings: ["scene-0061"] });
  });
});
