// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";

import type { CatalogBackend } from "@digitalis/suite-base/components/Catalog/types";
import { useCatalogUrl } from "@digitalis/suite-base/components/Catalog/useCatalogUrl";

import { CatalogUrlView } from "./CatalogUrlView";

vi.mock("@digitalis/suite-base/components/Catalog/useCatalogUrl", () => ({
  useCatalogUrl: vi.fn(),
}));
vi.mock("@digitalis/suite-base/components/Catalog/Catalog", () => ({
  default: ({ folder }: { folder: CatalogBackend }) => (
    <ul>
      {folder.recordings.map(({ id }) => (
        <li key={id}>{id}</li>
      ))}
    </ul>
  ),
}));

const backend = (fields: Partial<CatalogBackend>): CatalogBackend => ({
  recordings: [],
  open: async () => {},
  loadPreview: async () => [],
  ...fields,
});

it("shows the recordings while the server still indexes them", () => {
  vi.mocked(useCatalogUrl).mockReturnValue(backend({ progress: { done: 0, total: 1 } }));
  const view = <CatalogUrlView url="https://example.com" onBack={() => {}} onOpened={() => {}} />;
  const { rerender } = render(view);
  expect(screen.getByRole("progressbar")).toBeTruthy();

  vi.mocked(useCatalogUrl).mockReturnValue(
    backend({
      progress: { done: 1, total: 2 },
      recordings: [
        { id: "a", name: "a", source: { type: "remote-file", url: "https://example.com/a.mcap" } },
      ],
    }),
  );
  rerender(<CatalogUrlView url="https://example.com" onBack={() => {}} onOpened={() => {}} />);

  expect(screen.getByText("a")).toBeTruthy();
});
