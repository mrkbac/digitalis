/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, within } from "@testing-library/react";

import MockPanelContextProvider from "@digitalis/suite-base/components/MockPanelContextProvider";
import PanelSetup from "@digitalis/suite-base/stories/PanelSetup";

import ChangePanelMenu from "./ChangePanelMenu";

describe("ChangePanelMenu", () => {
  it("stays open in a panel's own window when its menu item is clicked", async () => {
    // Given the submenu open in another window, whose nodes have classes of their own
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const panelWindow = frame.contentDocument!;
    const item = panelWindow.createElement("button");
    const elsewhere = panelWindow.createElement("button");
    const root = panelWindow.createElement("div");
    panelWindow.body.append(item, elsewhere, root);
    const onClose = vi.fn();
    const { unmount } = render(
      <PanelSetup>
        <MockPanelContextProvider>
          <ChangePanelMenu anchorEl={item} onClose={onClose} />
        </MockPanelContextProvider>
      </PanelSetup>,
      { container: root },
    );
    await within(panelWindow.body).findByPlaceholderText("Search panels");
    // The listener ignores the click that opened it
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Then a click on its item keeps it open, and one elsewhere closes it
    fireEvent.click(item);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(elsewhere);
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    frame.remove();
  });
});
