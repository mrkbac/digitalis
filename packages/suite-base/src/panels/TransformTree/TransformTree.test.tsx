/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import PanelSetup, { Fixture } from "@digitalis/suite-base/test/PanelSetup";

import TransformTree from "./index";

const ROW_HEIGHT = 22;
const VIEW_HEIGHT = 10 * ROW_HEIGHT;
const LINKS = Array.from({ length: 200 }, (_, i) => `link_${String(i).padStart(3, "0")}`);

/** map -> base_link -> link_000 … link_199, and link_150 -> camera */
const FRAMES: [parent: string, child: string][] = [
  ["map", "base_link"],
  ...LINKS.map((link): [string, string] => ["base_link", link]),
  ["link_150", "camera"],
];

function fixture(frames: [parent: string, child: string][]): Fixture {
  const topic = "/tf_static";
  const schemaName = "foxglove.FrameTransform";
  const time = { sec: 1, nsec: 0 };
  return {
    topics: [{ name: topic, schemaName }],
    frame: {
      [topic]: frames.map(([parent, child]) => ({
        topic,
        schemaName,
        receiveTime: time,
        sizeInBytes: 0,
        message: {
          timestamp: time,
          parent_frame_id: parent,
          child_frame_id: child,
          translation: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      })),
    },
    activeData: { currentTime: time },
  };
}

async function setup(frames = FRAMES) {
  render(
    <PanelSetup fixture={fixture(frames)}>
      <TransformTree />
    </PanelSetup>,
  );
  await screen.findByRole("table");
}

const row = (frame: string) => document.querySelector<HTMLElement>(`tr[data-copy-name="${frame}"]`);
const shownFrames = () =>
  [...document.querySelectorAll<HTMLElement>("tr[data-copy-name]")].map(
    (element) => element.dataset.copyName,
  );

function scrollTo(top: number) {
  const scroller = screen.getByRole("table").parentElement!;
  act(() => {
    scroller.scrollTop = top;
    fireEvent.scroll(scroller);
  });
}

function filterFrames(value: string) {
  fireEvent.change(screen.getByLabelText("Filter frames"), { target: { value } });
}

describe("TransformTree panel", () => {
  // jsdom has no layout
  beforeEach(() => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(VIEW_HEIGHT);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1200, ROW_HEIGHT),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders every row of a small tree, without spacers", async () => {
    await setup(FRAMES.slice(0, 5));
    expect(shownFrames()).toEqual(["map", "base_link", ...LINKS.slice(0, 4)]);
    expect(document.querySelectorAll("tbody tr")).toHaveLength(6);
  });

  it("renders only the rows in view and tells their place among all rows", async () => {
    await setup();
    const table = screen.getByRole("table");
    // 203 frames and the header
    expect(table).toHaveAttribute("aria-rowcount", "204");
    expect(within(table).getAllByRole("row")[0]).toHaveAttribute("aria-rowindex", "1");
    expect(row("map")).toHaveAttribute("aria-rowindex", "2");
    expect(row("link_100")).toBeNull();
    expect(shownFrames().length).toBeLessThan(40);

    scrollTo(100 * ROW_HEIGHT);
    expect(row("link_100")).toHaveAttribute("aria-rowindex", "104");
    expect(row("map")).toBeNull();
    expect(shownFrames().length).toBeLessThan(40);
  });

  it("reserves the height of stacked rows on a phone", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media === "(hover: none)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 400, 56),
    );
    await setup();
    const spacer = document.querySelector<HTMLElement>("tbody tr:last-child")!;
    expect(parseFloat(spacer.style.height)).toBe((203 - shownFrames().length) * 56);
  });

  it("collapses and expands a frame", async () => {
    await setup();
    fireEvent.click(within(row("base_link")!).getByRole("button", { name: "Collapse" }));
    expect(shownFrames()).toEqual(["map", "base_link"]);
    expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "3");

    fireEvent.click(within(row("base_link")!).getByRole("button", { name: "Expand" }));
    expect(row("link_000")).toBeInTheDocument();
  });

  it("keeps the focus on a row that is scrolled out of view, so Escape closes its editor", async () => {
    await setup();
    const link = row("link_005")!;
    act(() => {
      link.focus();
    });
    fireEvent.keyDown(link, { key: "Enter" });
    expect(screen.getByTestId("offset-editor")).toBeInTheDocument();

    scrollTo(100 * ROW_HEIGHT);
    expect(link).toHaveFocus();
    // Its neighbors too, for the Tab key
    expect(shownFrames().slice(0, 3)).toEqual(["link_004", "link_005", "link_006"]);
    // The rows in view stay in place: spacers fill the rows left out before, between and after
    const heights = [...document.querySelectorAll<HTMLElement>("tbody tr")].map((element) =>
      element.dataset.copyName != undefined ? ROW_HEIGHT : parseFloat(element.style.height),
    );
    expect(heights.reduce((sum, height) => sum + height, 0)).toBe(203 * ROW_HEIGHT);

    fireEvent.keyDown(link, { key: "Escape" });
    expect(screen.queryByTestId("offset-editor")).not.toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it("keeps the selected row when it is scrolled out of view", async () => {
    await setup();
    fireEvent.click(row("link_005")!);
    scrollTo(100 * ROW_HEIGHT);
    expect(row("link_005")).toHaveAttribute("aria-current", "true");
  });

  it("filters frames by name and keeps the ancestors of matches", async () => {
    await setup();
    filterFrames(" CAMERA ");
    expect(shownFrames()).toEqual(["map", "base_link", "link_150", "camera"]);
    expect(screen.getByTestId("filter-count")).toHaveTextContent("1 / 203");

    filterFrames("");
    expect(row("link_000")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-count")).not.toBeInTheDocument();
  });

  it("finds frames below a collapsed frame", async () => {
    await setup();
    fireEvent.click(within(row("base_link")!).getByRole("button", { name: "Collapse" }));
    filterFrames("camera");
    expect(row("camera")).toBeInTheDocument();
    filterFrames("");
    expect(shownFrames()).toEqual(["map", "base_link"]);
  });

  it("shows the whole tree in a topic's peek, marks its frames and offers no changes", async () => {
    const { topics, frame, activeData } = fixture([
      ["map", "base_link"],
      ["base_link", "camera"],
    ]);
    const [message] = fixture([["odom", "map"]]).frame!["/tf_static"]!;
    render(
      <OneOffPanelContext.Provider
        value={{ pin: vi.fn(), close: vi.fn(), isPeek: true, peekTopic: "/tf" }}
      >
        <PanelSetup
          fixture={{
            topics: [...topics!, { name: "/tf", schemaName: "foxglove.FrameTransform" }],
            frame: { ...frame, "/tf": [{ ...message!, topic: "/tf" }] },
            activeData,
          }}
        >
          <TransformTree />
        </PanelSetup>
      </OneOffPanelContext.Provider>,
    );
    await screen.findByText("1 of 3 frames from this topic");

    expect(shownFrames()).toEqual(["odom", "map", "base_link", "camera"]);
    const isMuted = (name: string) => row(name)!.className.includes("otherTopicRow");
    expect(["odom", "map", "base_link", "camera"].filter(isMuted)).toEqual([
      "odom",
      "base_link",
      "camera",
    ]);
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Frame",
      "x (m)",
      "y (m)",
      "z (m)",
    ]);
    fireEvent.click(row("map")!);
    expect(screen.queryByTestId("offset-editor")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Attach|Measure/ })).not.toBeInTheDocument();
  });

  it("keeps the table when no frame matches", async () => {
    await setup();
    filterFrames("nothing");
    expect(shownFrames()).toEqual([]);
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
});
