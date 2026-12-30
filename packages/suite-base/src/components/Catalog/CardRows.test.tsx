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
      <CardRows recordings={recordings} gridRef={ref}>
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

  const rows = [...container.querySelectorAll("[data-index]")];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThan(10);
  expect([...rows[1]!.querySelectorAll("button")].map((card) => card.textContent)).toEqual([
    "run 3",
    "run 4",
    "run 5",
  ]);
});
