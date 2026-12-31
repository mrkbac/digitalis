// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { CatalogMomentResults } from "./CatalogMomentResults";
import type { CatalogBackend, CatalogMoments, CatalogRecording } from "./types";

vi.mock("@digitalis/suite-base/hooks/useAppTimeFormat", () => ({
  useAppTimeFormat: () => ({ timeZone: "UTC" }),
}));

vi.mock("@digitalis/suite-base/util/httpProxy", () => ({
  needsHttpProxy: vi.fn(() => false),
  proxiedFetch: vi.fn(),
}));

const recordings: CatalogRecording[] = ["scene-0061", "scene-0103"].map((id, index) => ({
  id,
  name: id,
  size: (index + 1) * 1024 ** 3,
  source: { type: "remote-file", url: `https://example.com/${id}.mcap` },
}));
const moment = (recordingId: string, sec: number) => ({
  recordingId,
  topic: "/CAM_FRONT",
  time: { sec, nsec: 0 },
  image: `https://example.com/${recordingId}-${sec}.jpg`,
});
const FOUND: CatalogMoments = {
  moments: [moment("scene-0103", 1533151621), moment("scene-0061", 1532402927), moment("gone", 1)],
};

function setup(searchMoments: NonNullable<CatalogBackend["searchMoments"]>, query: string) {
  const onOpen = vi.fn();
  const element = (nextQuery: string) => (
    <CatalogMomentResults
      recordings={recordings}
      query={nextQuery}
      searchMoments={searchMoments}
      titleOf={(recording) => recording.name}
      onOpen={onOpen}
    />
  );
  const { rerender } = render(element(query));
  return {
    onOpen,
    setQuery: (nextQuery: string) => {
      rerender(element(nextQuery));
    },
  };
}

describe("CatalogMomentResults", () => {
  it("opens a found moment at its time", async () => {
    const searchMoments = vi.fn(async () => FOUND);
    const { onOpen } = setup(searchMoments, "a bus");

    const buttons = await screen.findAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      expect.stringContaining("scene-0103"),
      expect.stringContaining("scene-0061"),
    ]);
    fireEvent.click(buttons[0]!);

    expect(onOpen).toHaveBeenCalledWith(recordings[1], { sec: 1533151621, nsec: 0 });
  });

  it("searches only the free text, in the recordings that match the filters", async () => {
    const searchMoments = vi.fn(async () => FOUND);
    setup(searchMoments, "a bus size<1.5GB");

    expect(await screen.findAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button").textContent).toContain("scene-0061");
    expect(searchMoments).toHaveBeenCalledWith("a bus", expect.anything(), ["scene-0061"]);
  });

  it("asks nothing when no recording matches the filters", async () => {
    const searchMoments = vi.fn(async () => FOUND);
    setup(searchMoments, "a bus size<1KB");

    expect(await screen.findByText("No pictures found.")).toBeTruthy();
    expect(searchMoments).not.toHaveBeenCalled();
  });

  it("shows and asks nothing without free text", () => {
    const searchMoments = vi.fn(async () => FOUND);
    setup(searchMoments, "size<2GB");

    expect(screen.queryByRole("region")).toBeNull();
    expect(searchMoments).not.toHaveBeenCalled();
  });

  it("searches once typing stops, and drops outdated answers", async () => {
    const answers: ((found: CatalogMoments) => void)[] = [];
    const searchMoments = vi.fn(
      async (_text: string, _signal: AbortSignal) =>
        await new Promise<CatalogMoments>((resolve) => {
          answers.push(resolve);
        }),
    );
    const { setQuery } = setup(searchMoments, "bus");
    setQuery("bus st");
    setQuery("bus stop");

    await waitFor(() => {
      expect(searchMoments).toHaveBeenLastCalledWith("bus stop", expect.anything(), undefined);
    });
    expect(searchMoments).toHaveBeenCalledTimes(2);
    expect(searchMoments.mock.calls.map(([, signal]) => signal.aborted)).toEqual([true, false]);

    await act(async () => {
      answers[1]!({ moments: [moment("scene-0103", 1533151621)] });
    });
    await act(async () => {
      answers[0]!({ moments: [moment("scene-0061", 1532402927)] });
    });
    expect(screen.getByRole("button").textContent).toContain("scene-0103");
  });

  it("searches again until all recordings are searched", async () => {
    vi.useFakeTimers();
    try {
      const searchMoments = vi
        .fn()
        .mockResolvedValueOnce({ moments: [], searched: 1, total: 2 })
        .mockRejectedValueOnce(new Error("HTTP 503"))
        .mockResolvedValueOnce({ ...FOUND, searched: 2, total: 2 });
      setup(searchMoments, "bus");
      const advance = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };

      await advance(1_000);
      expect(screen.getByRole("status").textContent).toBe("1 of 2 recordings searched so far");
      await advance(10_000);
      expect(searchMoments).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("status").textContent).toBe("1 of 2 recordings searched so far");
      await advance(20_000);
      expect(screen.getAllByRole("button")).toHaveLength(2);
      await advance(600_000);
      expect(searchMoments).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps searching every few minutes while nothing changes", async () => {
    vi.useFakeTimers();
    try {
      const searchMoments = vi.fn(async () => ({ moments: [], searched: 1, total: 2 }));
      setup(searchMoments, "bus");
      const countDuring = async (ms: number) => {
        searchMoments.mockClear();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
        return searchMoments.mock.calls.length;
      };

      // After 10, 20, 40, 80, 160 and 300 s
      expect(await countDuring(620_000)).toBe(6);
      expect(await countDuring(3_600_000)).toBe(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells how much is searched so far, and why a search failed", async () => {
    const searchMoments = vi
      .fn()
      .mockResolvedValueOnce({ ...FOUND, searched: 2, total: 5 })
      .mockRejectedValueOnce(new Error("HTTP 503"));
    const { setQuery } = setup(searchMoments, "bus");
    expect(await screen.findByText("2 of 5 recordings searched so far")).toBeTruthy();

    setQuery("tram");

    expect(await screen.findByText("Could not search the pictures: HTTP 503")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows pictures that the browser would block through the proxy", async () => {
    vi.mocked(needsHttpProxy).mockReturnValue(true);
    vi.mocked(proxiedFetch).mockImplementation(async () => new Response("jpeg"));
    let created = 0;
    URL.createObjectURL = vi.fn(() => `blob:picture-${++created}`);
    const revoke = vi.fn();
    URL.revokeObjectURL = revoke;
    const { setQuery } = setup(async () => FOUND, "a bus");

    await waitFor(() => {
      const images = [...document.querySelectorAll("img")].map((image) => image.src);
      expect(images).toHaveLength(2);
      expect(new Set(images)).toEqual(new Set(["blob:picture-1", "blob:picture-2"]));
    });
    expect(revoke).not.toHaveBeenCalled();
    setQuery("");

    expect(revoke.mock.calls.flat().sort()).toEqual(["blob:picture-1", "blob:picture-2"]);
  });
});
