// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { useRef } from "react";

import { CardRows } from "./CardRows";
import type { CatalogRecording } from "./types";

const recordings = Array.from({ length: 1000 }, (_value, index): CatalogRecording => ({
  id: `${index}`,
  name: `run ${index}`,
  source: { type: "remote-file", url: `https://example.com/${index}.mcap` },
}));

function Grid() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref}>
      <CardRows recordings={recordings} selectedId="600" gridRef={ref}>
        {(recording) => <button key={recording.id}>{recording.name}</button>}
      </CardRows>
    </div>
  );
}

it("renders only the cards on screen, in as many columns as fit", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(230);

  const { container } = render(<Grid />);

  const cards = [...container.querySelectorAll("button")].map((card) => card.textContent);
  expect(cards.slice(0, 4)).toEqual(["run 0", "run 1", "run 2", "run 3"]);
  expect(cards.length).toBeLessThan(30);
  // The row of the selected card, so that it can have the focus
  expect(cards.slice(-3)).toEqual(["run 600", "run 601", "run 602"]);
  const [first, , third, fourth] = container.querySelectorAll<HTMLElement>("[data-index]");
  expect(first!.style.width).toBe(third!.style.width);
  expect([first, third, fourth].map((card) => card!.dataset.index)).toEqual(["0", "0", "1"]);
});
