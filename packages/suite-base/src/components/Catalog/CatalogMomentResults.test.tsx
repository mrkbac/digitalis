// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CatalogMomentResults } from "./CatalogMomentResults";
import type { CatalogBackend, CatalogMoments, CatalogRecording } from "./types";

vi.mock("@digitalis/suite-base/hooks/useAppTimeFormat", () => ({
  useAppTimeFormat: () => ({ timeZone: "UTC" }),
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

  it("searches only the free text, and applies filters to the results", async () => {
    const searchMoments = vi.fn(async () => FOUND);
    setup(searchMoments, "a bus size<1.5GB");

    expect(await screen.findAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button").textContent).toContain("scene-0061");
    expect(searchMoments).toHaveBeenCalledWith("a bus", expect.anything());
  });

  it("shows and asks nothing without free text", () => {
    const searchMoments = vi.fn(async () => FOUND);
    setup(searchMoments, "size<2GB");

    expect(screen.queryByRole("region")).toBeNull();
    expect(searchMoments).not.toHaveBeenCalled();
  });

  it("searches once typing stops, and drops outdated answers", async () => {
    const signals: AbortSignal[] = [];
    const searchMoments = vi.fn(async (_text: string, signal: AbortSignal) => {
      signals.push(signal);
      return FOUND;
    });
    const { setQuery } = setup(searchMoments, "bus");
    setQuery("bus st");
    setQuery("bus stop");

    await waitFor(() => {
      expect(searchMoments).toHaveBeenLastCalledWith("bus stop", expect.anything());
    });
    expect(searchMoments).toHaveBeenCalledTimes(2);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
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
});
