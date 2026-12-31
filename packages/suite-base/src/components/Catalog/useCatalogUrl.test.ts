/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { useAppLaunch } from "@digitalis/suite-base/util/appLaunch";
import { parseAppURLState } from "@digitalis/suite-base/util/appURLState";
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

  it.each([
    [
      { url: "drive_0.mcap" },
      { dsParams: { name: "Drive", url: "https://example.com/drive_0.mcap" } },
    ],
    [
      { url: "drive_0.mcap", urls: ["drive_0.mcap", "drive_1.mcap"] },
      {
        dsParams: { name: "Drive" },
        dsParamsArray: {
          urls: ["https://example.com/drive_0.mcap", "https://example.com/drive_1.mcap"],
        },
      },
    ],
  ])("opens a recording with all of its files: %j", async (files, expected) => {
    const recording = { id: "a", name: "Drive", source: { type: "remote-file", ...files } };
    vi.mocked(proxiedFetch).mockResolvedValueOnce(
      Response.json({ version: 1, recordings: [recording] }),
    );
    const { result } = renderHook(() => useCatalogUrl("https://example.com/catalog.json"));
    await waitFor(() => {
      expect(result.current.recordings).toHaveLength(1);
    });
    await act(async () => {
      await result.current.open(result.current.recordings[0]!);
    });
    expect(parseAppURLState(useAppLaunch.getState().url!)).toEqual({
      ds: "remote-file",
      ...expected,
    });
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

  describe("while the server is still indexing", () => {
    const url = "https://example.com/catalog.json";
    const entry = (id: string, extra: object = {}) => ({
      id,
      source: { type: "remote-file", url: `${id}.mcap` },
      ...extra,
    });
    const clip = { previews: [{ topic: "/CAM_FRONT", offsets: [0, 2], url: "a/{index}.jpg" }] };
    const respond = (catalog: object) => {
      vi.mocked(proxiedFetch).mockResolvedValueOnce(Response.json({ version: 1, ...catalog }));
    };

    beforeEach(() => {
      vi.mocked(proxiedFetch).mockReset();
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("reloads until everything is indexed and keeps unchanged recordings", async () => {
      respond({ recordings: [entry("a", clip), entry("b")], indexing: { done: 1, total: 2 } });
      const { result } = renderHook(() => useCatalogUrl(url));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.progress).toEqual({ done: 1, total: 2 });
      const [first, second] = result.current.recordings;

      respond({ recordings: [entry("a", clip), entry("b", clip), entry("c")] });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(result.current.progress).toBeUndefined();
      expect(result.current.recordings.map(({ id }) => id)).toEqual(["a", "b", "c"]);
      expect(result.current.recordings[0]).toBe(first);
      expect(result.current.recordings[1]).not.toBe(second);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(proxiedFetch).toHaveBeenCalledTimes(2);
    });

    it("keeps recordings with the same topics, and replaces those that got details", async () => {
      const [lidar, camera] = ["/LIDAR_TOP", "/CAM_FRONT"].map((name) => [{ name, schema: "" }]);
      respond({
        topicSets: [lidar],
        recordings: [entry("a", { topicSet: 0 }), entry("b", { topicSet: 0 })],
        indexing: { done: 1, total: 3 },
      });
      const { result } = renderHook(() => useCatalogUrl(url));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const [first] = result.current.recordings;
      expect(result.current.recordings[1]!.loadDetails).toBeUndefined();

      respond({
        topicSets: [camera, lidar],
        recordings: [
          entry("new", { topicSet: 0 }),
          entry("a", { topicSet: 1 }),
          entry("b", { topicSet: 1, details: "details/b" }),
        ],
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(result.current.recordings[1]).toBe(first);
      expect(result.current.recordings[2]!.loadDetails).toBeDefined();
    });

    it("keeps the recordings when a reload fails, and tries again", async () => {
      respond({ recordings: [entry("a")], indexing: { done: 0, total: 1 } });
      const { result } = renderHook(() => useCatalogUrl(url));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      vi.mocked(proxiedFetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
      vi.mocked(proxiedFetch).mockResolvedValueOnce(new Response(undefined, { status: 502 }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(result.current.error).toBeUndefined();
      expect(result.current.recordings).toHaveLength(1);

      respond({ recordings: [entry("a"), entry("b")] });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(result.current.recordings).toHaveLength(2);
    });

    it("stops once the catalog is closed", async () => {
      respond({ recordings: [], indexing: { done: 0, total: 1 } });
      const { unmount } = renderHook(() => useCatalogUrl(url));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      unmount();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(proxiedFetch).toHaveBeenCalledTimes(1);
    });
  });
});
