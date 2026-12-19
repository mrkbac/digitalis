/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import PanelCatalogContext, {
  PanelCatalog as PanelCatalogType,
  PanelInfo,
} from "@digitalis/suite-base/context/PanelCatalogContext";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { AddPanelMenu } from "./AddPanelMenu";

const addPanel = vi.fn();
vi.mock("@digitalis/suite-base/hooks/useAddPanel", () => ({ default: () => addPanel }));
vi.mock("@digitalis/suite-base/hooks/useNarrowWindow", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNarrowWindow: () => true,
}));
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: () => [],
}));

const panels: PanelInfo[] = [{ title: "Plot", type: "Plot", module: vi.fn() }];
const catalog = {
  getPanels: () => panels,
  getPanelByType: (type: string) => panels.find((p) => p.type === type),
} as unknown as PanelCatalogType;

describe("AddPanelMenu in a narrow window", () => {
  it("is a full-screen page that adds the tapped panel, or closes with its X", async () => {
    const handleClose = vi.fn();
    render(
      <ThemeProvider isDark={false}>
        <PanelCatalogContext.Provider value={catalog}>
          <AddPanelMenu open handleClose={handleClose} />
        </PanelCatalogContext.Provider>
      </ThemeProvider>,
    );

    const dialog = screen.getByRole("dialog", { name: "Add panel" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(handleClose).toHaveBeenCalledTimes(1);
    expect(addPanel).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByTestId("panel-menu-item Plot"));
    expect(addPanel).toHaveBeenCalledWith({ type: "Plot", config: undefined });
    expect(handleClose).toHaveBeenCalledTimes(2);
  });
});
