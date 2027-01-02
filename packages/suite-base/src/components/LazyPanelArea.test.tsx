/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";

/** A LazyPanelArea that has loaded nothing yet */
async function importFresh(): Promise<typeof import("./LazyPanelArea")> {
  vi.resetModules();
  setDownload({ isMissing: false });
  return await import("./LazyPanelArea");
}

function setDownload({ isMissing }: { isMissing: boolean }): void {
  vi.doMock("./PanelArea", () => {
    if (isMissing) {
      throw new Error("chunk missing");
    }
    return {
      default: ({ isSingle }: { isSingle: boolean }) => (
        <p>{isSingle ? "one panel" : "all panels"}</p>
      ),
    };
  });
}

describe("LazyPanelArea", () => {
  it("shows the panels in the first render once its code is loaded", async () => {
    const { LazyPanelArea, loadPanelArea } = await importFresh();
    await loadPanelArea();

    render(<LazyPanelArea isSingle={false} barContainer={null} />);

    expect(screen.queryByText("all panels")).not.toBeNull();
  });

  it("loads its code when it is shown first", async () => {
    const { LazyPanelArea } = await importFresh();

    const { container } = render(<LazyPanelArea isSingle barContainer={null} />);
    expect(container.textContent).toBe("");

    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(screen.queryByText("one panel")).not.toBeNull();
  });

  it("tries again after a failed download", async () => {
    const { loadPanelArea } = await importFresh();
    setDownload({ isMissing: true });
    await expect(loadPanelArea()).rejects.toThrow();

    setDownload({ isMissing: false });
    await expect(loadPanelArea()).resolves.toBeUndefined();
  });
});
