/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useContext } from "react";

import CurrentLayoutContext, {
  ICurrentLayout,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelsActions } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import PanelSetup from "@digitalis/suite-base/stories/PanelSetup";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import { OneOffPanelHost } from "./OneOffPanelHost";
import { oneOffLayout, oneOffPanelId, openOneOffPanel, useOneOffPanels } from "./oneOffPanels";

const ID = oneOffPanelId("CallService");

beforeAll(() => {
  // jsdom lacks it; useAddPanel measures the panels on screen to place a pinned one
  Element.prototype.checkVisibility = () => true;
});

afterEach(() => {
  // Closes a panel a test left open while it is still mounted
  act(() => {
    useOneOffPanels.setState({ open: undefined, configs: {} });
  });
});

function withLayout(): ICurrentLayout {
  let layout: ICurrentLayout | undefined;
  function Capture() {
    layout = useContext(CurrentLayoutContext);
    return undefined;
  }
  render(
    <MockCurrentLayoutProvider initialState={{ configById: { "Plot!a": { x: 1 } } }}>
      <Capture />
    </MockCurrentLayoutProvider>,
  );
  return layout!;
}

describe("oneOffLayout", () => {
  it("keeps the one-off panel's config out of the layout and passes the rest through", () => {
    const base = withLayout();
    const overlay = oneOffLayout(base, "CallService", () => {});
    const listener = vi.fn();
    overlay.addLayoutStateListener(listener);

    act(() => {
      overlay.actions.savePanelConfigs({
        configs: [
          { id: ID, config: { text: "hi" } },
          { id: "Plot!a", config: { x: 2 } },
        ],
      });
    });

    expect(overlay.actions.getCurrentLayoutState().selectedLayout?.data?.configById).toEqual({
      "Plot!a": { x: 2 },
      [ID]: { text: "hi" },
    });
    expect(base.actions.getCurrentLayoutState().selectedLayout?.data?.configById).toEqual({
      "Plot!a": { x: 2 },
    });
    expect(useOneOffPanels.getState().configs).toEqual({ CallService: { text: "hi" } });
    expect(listener).toHaveBeenLastCalledWith(overlay.actions.getCurrentLayoutState());

    // Merges like the layout, and an unchanged save keeps the same state
    const before = overlay.actions.getCurrentLayoutState();
    overlay.actions.savePanelConfigs({ configs: [{ id: ID, config: { text: "hi" } }] });
    expect(overlay.actions.getCurrentLayoutState()).toBe(before);

    overlay.removeLayoutStateListener(listener);
    listener.mockClear();
    overlay.actions.savePanelConfigs({ configs: [{ id: ID, config: { more: true } }] });
    expect(listener).not.toHaveBeenCalled();
    expect(useOneOffPanels.getState().configs.CallService).toEqual({ text: "hi", more: true });
  });

  it("closes the one-off panel instead of removing it from the layout", () => {
    const base = withLayout();
    const onClose = vi.fn();
    const overlay = oneOffLayout(base, "CallService", onClose);
    const before = base.actions.getCurrentLayoutState();
    overlay.actions.closePanel({ id: ID });
    expect(onClose).toHaveBeenCalled();
    expect(base.actions.getCurrentLayoutState()).toBe(before);
  });
});

describe("OneOffPanelHost", () => {
  it("shows the panel with its session config, and pins it to the layout with that config", async () => {
    const actions: PanelsActions[] = [];
    useOneOffPanels.setState({
      configs: { CallService: { [PANEL_TITLE_CONFIG_KEY]: "Quick note" } },
    });
    render(
      <PanelSetup
        onLayoutAction={(action) => {
          actions.push(action);
        }}
      >
        <OneOffPanelHost />
      </PanelSetup>,
    );
    act(() => {
      openOneOffPanel("CallService");
    });

    expect(await screen.findByText("Quick note")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Service Call" })).toBeTruthy();
    // It is outside the layout: nowhere to drag it to
    expect(screen.queryByTestId("panel-drag-grip")).toBeNull();
    // Nothing about it reached the layout (or its history)
    expect(JSON.stringify(actions)).not.toContain(ID);

    fireEvent.click(screen.getByTitle("Pin to layout"));
    const added = actions.find((action) => action.type === "ADD_PANEL");
    expect(added?.payload).toMatchObject({ config: { [PANEL_TITLE_CONFIG_KEY]: "Quick note" } });
    expect(added?.type === "ADD_PANEL" && added.payload.id).toMatch(/^CallService!/);
    expect(useOneOffPanels.getState().open).toBeUndefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes from the toolbar and with Escape", async () => {
    render(
      <PanelSetup>
        <OneOffPanelHost />
      </PanelSetup>,
    );
    act(() => {
      openOneOffPanel("CallService");
    });
    fireEvent.click(await screen.findByTitle("Close"));
    expect(useOneOffPanels.getState().open).toBeUndefined();

    act(() => {
      openOneOffPanel("CallService");
    });
    const dialog = await screen.findByRole("dialog");
    // Escape in a field is the field's own
    const field = document.createElement("input");
    dialog.appendChild(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(useOneOffPanels.getState().open).toBeDefined();
    // So is Escape a control inside handled (closing its own editor), not the popover's
    const control = document.createElement("div");
    control.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    dialog.appendChild(control);
    fireEvent.keyDown(control, { key: "Escape" });
    expect(useOneOffPanels.getState().open).toBeDefined();
    // Escape nothing inside handled closes it
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(useOneOffPanels.getState().open).toBeUndefined();
  });

  it("closes on Back in a narrow window, leaving the source open under it", async () => {
    // A phone: every media query of the narrow-window hook matches
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      render(
        <PanelSetup>
          <OneOffPanelHost />
        </PanelSetup>,
      );
      act(() => {
        openOneOffPanel("CallService");
      });
      await screen.findByRole("dialog", { name: "Service Call" });
      act(() => {
        window.history.back();
      });
      await waitFor(() => {
        expect(useOneOffPanels.getState().open).toBeUndefined();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
