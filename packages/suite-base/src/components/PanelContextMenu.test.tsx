/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { PanelContextMenu } from "@digitalis/suite-base/components/PanelContextMenu";
import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";

const getItems = () => [{ type: "item", label: "Copy image", onclick: vi.fn() }] as const;

function setup(): HTMLElement {
  render(
    <div className={PANEL_ROOT_CLASS_NAME} data-testid="panel">
      <PanelContextMenu getItems={getItems} />
    </div>,
  );
  return screen.getByTestId("panel");
}

function contextMenu(target: HTMLElement, pointerType: string | undefined): boolean {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  if (pointerType != undefined) {
    Object.defineProperty(event, "pointerType", { value: pointerType });
  }
  let notCanceled = true;
  act(() => {
    notCanceled = target.dispatchEvent(event);
  });
  return notCanceled;
}

describe("PanelContextMenu", () => {
  it("opens on a right click released without moving", () => {
    // Given a panel with a context menu
    const panel = setup();

    // When the right button is pressed and released
    fireEvent.mouseDown(panel, { button: 2 });
    fireEvent.mouseUp(panel, { button: 2 });

    // Then the menu opens
    expect(screen.getByRole("menuitem", { name: "Copy image" })).toBeInTheDocument();
  });

  it("stays closed after a right-drag, which pans the view", () => {
    // Given a panel with a context menu
    const panel = setup();

    // When the mouse moves while the right button is held, then the browser's menu event fires
    fireEvent.mouseDown(panel, { button: 2 });
    fireEvent.mouseMove(panel, { clientX: 20 });
    fireEvent.mouseUp(panel, { button: 2 });
    const notCanceled = contextMenu(panel, "mouse");

    // Then neither the panel's nor the browser's menu opens
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(notCanceled).toBe(false);
  });

  it("opens on a touch long press, which fires only contextmenu", () => {
    // Given a panel with a context menu
    const panel = setup();

    // When a long press fires contextmenu from a touch pointer
    const notCanceled = contextMenu(panel, "touch");

    // Then the panel's menu opens instead of the browser's
    expect(screen.getByRole("menuitem", { name: "Copy image" })).toBeInTheDocument();
    expect(notCanceled).toBe(false);
  });

  it("uses the last pressed pointer when contextmenu has no pointer type", () => {
    // Given a browser whose contextmenu is a plain MouseEvent, after a touch press
    const panel = setup();
    fireEvent.pointerDown(panel, { pointerType: "touch" });

    // When the long press fires contextmenu
    contextMenu(panel, undefined);

    // Then the menu opens
    expect(screen.getByRole("menuitem", { name: "Copy image" })).toBeInTheDocument();
  });

  it("leaves a mouse's contextmenu to the button release", () => {
    // Given a panel with a context menu
    const panel = setup();
    fireEvent.pointerDown(panel, { pointerType: "mouse" });

    // When a mouse fires contextmenu, as macOS does on press
    contextMenu(panel, undefined);

    // Then the menu waits for the release
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
  });

  it("stays closed when the panel has nothing to offer for the spot", () => {
    render(
      <div className={PANEL_ROOT_CLASS_NAME} data-testid="panel">
        <PanelContextMenu getItems={() => []} />
      </div>,
    );
    contextMenu(screen.getByTestId("panel"), "touch");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens in the window its panel is in", () => {
    // Given a panel in a window of its own
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const panelWindow = frame.contentDocument!;
    const root = panelWindow.createElement("div");
    panelWindow.body.append(root);
    const { unmount } = render(
      <div className={PANEL_ROOT_CLASS_NAME} data-testid="panel">
        <PanelContextMenu getItems={getItems} />
      </div>,
      { container: root },
    );

    // When its menu is asked for
    const panel = within(root).getByTestId("panel");
    fireEvent.mouseDown(panel, { button: 2 });
    fireEvent.mouseUp(panel, { button: 2 });

    // Then it opens there
    within(panelWindow.body).getByRole("menuitem", { name: "Copy image" });
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    unmount();
    frame.remove();
  });
});
