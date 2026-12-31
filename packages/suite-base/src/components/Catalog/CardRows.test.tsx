// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { act, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";

import { CardRows } from "./CardRows";
import type { CatalogRecording } from "./types";

const recordings = Array.from({ length: 1000 }, (_value, index): CatalogRecording => ({
  id: `${index}`,
  name: `run ${index}`,
  source: { type: "remote-file", url: `https://example.com/${index}.mcap` },
}));

function Grid({ selectedId }: { selectedId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} data-testid="scroller">
      <CardRows recordings={recordings} selectedId={selectedId} gridRef={ref}>
        {(recording) => <button key={recording.id}>{recording.name}</button>}
      </CardRows>
    </div>
  );
}

/** Shows cards in a grid of `width` px; `resize` gives it another width. */
function stubLayout(width: number) {
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public constructor(private callback: (entries: unknown[]) => void) {}
      private notify = () => {
        this.callback([]);
      };
      public observe() {
        observers.add(this.notify);
      }
      public unobserve() {}
      public disconnect() {
        observers.delete(this.notify);
      }
    },
  );
  const clientWidth = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(100_000);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    // Of a card with a 16:9 picture and a caption
    function offsetHeight(this: HTMLElement) {
      return ((parseFloat(this.style.width) - 18) * 9) / 16 + 62;
    },
  );
  return (newWidth: number) => {
    clientWidth.mockReturnValue(newWidth);
    act(() => {
      for (const notify of observers) {
        notify();
      }
    });
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("renders only the cards on screen, in as many columns as fit", () => {
  stubLayout(900);

  const { container } = render(<Grid selectedId="600" />);

  const cards = [...container.querySelectorAll("button")].map((card) => card.textContent);
  expect(cards.slice(0, 4)).toEqual(["run 0", "run 1", "run 2", "run 3"]);
  expect(cards.length).toBeLessThan(30);
  // The row of the selected card, so that it can have the focus
  expect(cards.slice(-3)).toEqual(["run 600", "run 601", "run 602"]);
  const [first, , third, fourth] = container.querySelectorAll<HTMLElement>("[data-index]");
  expect(first!.style.width).toBe(third!.style.width);
  expect([first, third, fourth].map((card) => card!.dataset.index)).toEqual(["0", "0", "1"]);
});

it.each([
  ["as many columns", 1300],
  ["fewer columns", 700],
])("keeps the first card on screen in its place with %s", async (_name, newWidth) => {
  const resize = stubLayout(1180);
  Element.prototype.scrollTo = function scrollTo(this: Element, options?: unknown) {
    this.scrollTop = (options as ScrollToOptions).top!;
    requestAnimationFrame(() => fireEvent.scroll(this));
  };
  const { container, getByTestId } = render(<Grid />);
  const scroller = getByTestId("scroller");
  const topOf = (name: string) => {
    const card = [...container.querySelectorAll("button")].find((e) => e.textContent === name);
    const [, top] = /, (.*)px\)/.exec(card!.parentElement!.style.transform)!;
    return Number(top) - scroller.scrollTop;
  };
  scroller.scrollTop = 20_000;
  fireEvent.scroll(scroller);
  const cards = [...container.querySelectorAll("button")].map((card) => card.textContent);
  const first = cards.find((name) => topOf(name) > -200)!;
  const before = topOf(first);

  resize(newWidth);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  expect(Math.abs(topOf(first) - before)).toBeLessThan(1);
});
