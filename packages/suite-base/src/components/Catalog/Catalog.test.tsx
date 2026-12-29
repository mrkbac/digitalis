// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";

import Catalog from "./Catalog";
import type { CatalogBackend, CatalogRecording } from "./types";

vi.mock("@digitalis/suite-base/hooks/useAppTimeFormat", () => ({
  useAppTimeFormat: () => ({ timeZone: "UTC" }),
}));

const day = (iso: string) => ({ sec: Date.parse(iso) / 1000, nsec: 0 });

const recordings: CatalogRecording[] = [
  {
    id: "long",
    name: "robot-1.local:8765",
    machine: "robot-1.local:8765",
    source: { type: "local-file", path: "browser/long.mcap" },
    start: day("2025-10-01T10:00:00Z"),
    end: day("2025-10-01T10:30:00Z"),
    size: 1024 ** 2,
  },
  {
    id: "short",
    name: "robot-2.local:8765",
    machine: "robot-2.local:8765",
    source: { type: "local-file", path: "browser/short.mcap" },
    start: day("2025-10-20T10:00:00Z"),
    end: day("2025-10-20T10:01:00Z"),
    size: 2 * 1024 ** 2,
  },
];

/** Asks first, like the live recordings' folder buttons. */
function StopUsingFolder({ onAnswer }: { onAnswer: (answer: string) => void }) {
  const [confirm, modal] = useConfirm();
  return (
    <>
      <button onClick={() => void confirm({ title: "Sure?", ok: "Stop" }).then(onAnswer)}>
        Stop using folder
      </button>
      {modal}
    </>
  );
}

let resize: (width: number) => void = () => {};

/** Lays the list out at `width`, on a phone or not. */
function setup({ isPhone, width }: { isPhone: boolean; width: number }) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: isPhone && query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const callbacks = new Set<ResizeObserverCallback>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      #callback: ResizeObserverCallback;
      public constructor(callback: ResizeObserverCallback) {
        this.#callback = callback;
      }
      public observe() {
        callbacks.add(this.#callback);
        this.#callback([entry(width)], this);
      }
      public unobserve() {}
      public disconnect() {
        callbacks.delete(this.#callback);
      }
    },
  );
  resize = (next) => {
    for (const callback of callbacks) {
      callback([entry(next)], {} as ResizeObserver);
    }
  };
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      public observe() {}
      public disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(width);
  const onAnswer = vi.fn();
  const rescan = vi.fn(async () => {});
  const folder = {
    id: "live",
    name: "Live recordings",
    recordings,
    open: vi.fn(),
    loadPreview: vi.fn(),
    rescan,
  } as unknown as CatalogBackend;
  render(
    <Catalog
      folder={folder}
      query=""
      onQueryChange={() => {}}
      lastOpenedByName={new Map()}
      info="3 MiB of 2 GiB"
      extraOptions={<StopUsingFolder onAnswer={onAnswer} />}
    />,
  );
  return { rescan, onAnswer };
}

const entry = (width: number) => ({ contentRect: { width } }) as ResizeObserverEntry;
const rows = () => screen.getAllByRole("button", { name: /MiB/, hidden: true });
const openOptions = () => {
  fireEvent.click(screen.getByRole("button", { name: "View" }));
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("titles a phone's live recordings by time and keeps the controls behind one button", async () => {
  const { rescan } = setup({ isPhone: true, width: 380 });
  expect(rows().map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^Oct 20, 2025.*robot-2 · 1:00/),
    expect.stringMatching(/^Oct 1, 2025.*robot-1 · 30:00/),
  ]);
  expect(screen.queryByRole("button", { name: "Timeline" })).toBeNull();

  openOptions();
  expect(screen.getByText("Stop using folder")).toBeTruthy();
  fireEvent.click(screen.getByText("Duration"));
  expect(rows()[0]!.textContent).toMatch(/robot-1/);
  fireEvent.click(screen.getByRole("button", { name: "Rescan" }));
  expect(rescan).toHaveBeenCalledOnce();
  await waitFor(() => {
    expect(screen.queryByText("Stop using folder")).toBeNull();
  });
});

it("says which section a phone shows, with a way back", async () => {
  setup({ isPhone: true, width: 380 });
  openOptions();
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  await waitFor(() => {
    expect(screen.queryByText("Stop using folder")).toBeNull();
  });
  expect(screen.getByText("robot-1.local:8765")).toBeTruthy();

  fireEvent.click(screen.getByText("Devices").closest(".ui-Chip")!.querySelector("button, svg")!);
  expect(rows()).toHaveLength(2);
});

it("keeps a desktop's rows in place when the list gets narrow", () => {
  setup({ isPhone: false, width: 900 });
  const places = () => rows().map((row) => row.style.transform);
  const before = places();
  act(() => {
    resize(500);
  });
  expect(before).toEqual(["translateY(0px)", "translateY(52px)"]);
  expect(places()).toEqual(before);
});

it("lets a button in the options ask before it acts", async () => {
  const { onAnswer } = setup({ isPhone: true, width: 380 });
  openOptions();
  fireEvent.click(screen.getByText("Stop using folder"));
  const stop = await screen.findByRole("button", { name: "Stop" });
  stop.focus();
  fireEvent.pointerDown(stop);
  fireEvent.click(stop);
  await waitFor(() => {
    expect(onAnswer).toHaveBeenCalledWith("ok");
  });
});
