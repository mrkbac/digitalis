/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { useCallback } from "react";

import { useAgentStatus } from "@digitalis/suite-base/components/AgentChat/agentStatus";
import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { PanelCatalog } from "@digitalis/suite-base/components/PanelCatalog";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { PanelActionsDropdown } from "@digitalis/suite-base/components/PanelToolbar/PanelActionsDropdown";
import {
  PanelMenuItem,
  panelMenuItems,
  usePanelMenuItems,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import { usePanelTopicsStore } from "@digitalis/suite-base/components/panelTopics";
import { PanelContextType } from "@digitalis/suite-base/components/types";
import PanelCatalogContext, {
  PanelCatalog as PanelCatalogType,
} from "@digitalis/suite-base/context/PanelCatalogContext";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { Menu } from "@digitalis/suite-base/ui";

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useCurrentLayoutActions: () => ({
    swapPanel: vi.fn(),
    closePanel: vi.fn(),
    splitPanel: vi.fn(),
    getCurrentLayoutState: () => ({}),
  }),
}));

const panels = [
  { title: "Plot", type: "Plot", module: vi.fn() },
  { title: "Raw Messages", type: "RawMessages", module: vi.fn() },
];
const catalog = {
  getPanels: () => panels,
  getPanelByType: (type: string) => panels.find((panel) => panel.type === type),
} as unknown as PanelCatalogType;

function Providers({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <ThemeProvider isDark={false}>
      <PanelCatalogContext.Provider value={catalog}>
        <PanelContext.Provider
          value={
            {
              id: "Tab!a",
              type: "Tab",
              title: "Tabs",
              config: { foxglovePanelTitle: "Overview" },
            } as unknown as PanelContextType<PanelConfig>
          }
        >
          {children}
        </PanelContext.Provider>
      </PanelCatalogContext.Provider>
    </ThemeProvider>
  );
}

function searchField(): HTMLElement {
  return screen.getByPlaceholderText("Search panels");
}

describe("panel catalog search focus", () => {
  it("focuses the search field when the catalog opens in a menu", () => {
    // Given a catalog in a menu, like the app bar's "Add panel" menu, which focuses its list
    // right after it opens
    // When it opens
    render(
      <Providers>
        <Menu open anchorEl={document.body}>
          <PanelCatalog isMenu onPanelSelect={vi.fn()} />
        </Menu>
      </Providers>,
    );

    // Then the search field has focus
    expect(searchField()).toHaveFocus();
  });

  it("keeps the Change panel submenu open with its search focused when its item is clicked", async () => {
    // Given an open panel menu
    const user = userEvent.setup();
    render(
      <Providers>
        <PanelActionsDropdown isUnknownPanel={false} />
      </Providers>,
    );
    await user.click(screen.getByTestId("panel-menu"));

    // When "Change panel" is clicked, twice
    await user.click(screen.getByRole("menuitem", { name: "Change panel" }));
    await user.click(screen.getByRole("menuitem", { name: "Change panel" }));

    // Then the submenu stays open with its search focused
    expect(searchField()).toHaveFocus();
  });

  it("closes the Change panel submenu on a click outside it", async () => {
    // Given an open Change panel submenu
    const user = userEvent.setup();
    render(
      <Providers>
        <PanelActionsDropdown isUnknownPanel={false} />
      </Providers>,
    );
    await user.click(screen.getByTestId("panel-menu"));
    await user.click(screen.getByRole("menuitem", { name: "Change panel" }));
    expect(searchField()).toBeInTheDocument();

    // When the user clicks outside the submenu and its menu item
    await user.click(document.body);

    // Then the submenu closes
    expect(screen.queryByPlaceholderText("Search panels")).not.toBeInTheDocument();
  });

  it("closes the Change panel submenu on Escape in its search", async () => {
    // Given an open Change panel submenu with the focus in its search
    const user = userEvent.setup();
    render(
      <Providers>
        <PanelActionsDropdown isUnknownPanel={false} />
      </Providers>,
    );
    await user.click(screen.getByTestId("panel-menu"));
    await user.click(screen.getByRole("menuitem", { name: "Change panel" }));
    expect(searchField()).toHaveFocus();

    // When Escape is pressed
    await user.keyboard("{Escape}");

    // Then the submenu closes
    expect(screen.queryByPlaceholderText("Search panels")).not.toBeInTheDocument();
  });
});

describe("opening the menu from the keyboard", () => {
  it("starts at the first item", async () => {
    // Given the focused menu button
    const user = userEvent.setup();
    render(
      <Providers>
        <PanelActionsDropdown isUnknownPanel={false} />
      </Providers>,
    );
    await user.tab();

    // When it is pressed
    await user.keyboard("{Enter}");

    // Then the first item has the focus
    await waitFor(() => {
      expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();
    });
  });
});

describe("ask the agent", () => {
  it("leaves a question about the panel, with its id, for the agent", async () => {
    // Given an open panel menu
    const user = userEvent.setup();
    render(
      <Providers>
        <PanelActionsDropdown isUnknownPanel={false} />
      </Providers>,
    );
    await user.click(screen.getByTestId("panel-menu"));

    // When "Ask the agent" is clicked
    await user.click(screen.getByRole("menuitem", { name: "Ask the agent about this panel" }));

    // Then the agent gets a draft naming the panel and its id, and the menu closes
    expect(useAgentStatus.getState().draft).toBe('About the panel "Overview" (Tab!a): ');
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("panel actions", () => {
  const button = {
    id: "plotDownloadImage",
    icon: () => <svg />,
    placement: "menu",
  } as const satisfies PanelButton;

  function Actions({ items }: { items: readonly PanelMenuItem[] }): React.JSX.Element {
    const getItems = useCallback(() => items, [items]);
    usePanelMenuItems(getItems);
    return <PanelActionsDropdown isUnknownPanel={false} />;
  }

  it("lists the panel's own actions and runs one when clicked", async () => {
    // Given a panel that lists an action in its More menu
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Providers>
        <Actions items={[{ button, onClick }]} />
      </Providers>,
    );

    // When the menu opens and the action is clicked
    await user.click(screen.getByTestId("panel-menu"));
    await user.click(screen.getByRole("menuitem", { name: "Download image" }));

    // Then the action runs and the menu closes
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("shows a disabled action as disabled", async () => {
    // Given a panel whose action can't run yet
    const user = userEvent.setup();
    render(
      <Providers>
        <Actions items={[{ button, onClick: vi.fn(), disabled: true }]} />
      </Providers>,
    );

    // When the menu opens
    await user.click(screen.getByTestId("panel-menu"));

    // Then the action is listed but disabled
    expect(screen.getByRole("menuitem", { name: "Download image" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("forgets the actions of a panel that unmounted", () => {
    // Given a panel that listed an action
    const { unmount } = render(
      <Providers>
        <Actions items={[{ button, onClick: vi.fn() }]} />
      </Providers>,
    );
    expect(panelMenuItems("Tab!a")).toHaveLength(1);

    // When it unmounts
    unmount();

    // Then its actions are gone
    expect(panelMenuItems("Tab!a")).toEqual([]);
  });

  // When this fails for a new item: add it to the commands beside the menu
  it("offers every action of the menu in the command palette", async () => {
    const user = userEvent.setup();
    render(
      <Providers>
        <Actions items={[{ button, onClick: vi.fn() }]} />
      </Providers>,
    );
    await user.click(screen.getByTestId("panel-menu"));

    const items = screen.getAllByRole("menuitem").map((element) => element.textContent);
    const commands = contributedCommands("Tab!a").map(({ title }) => title.replace("…", ""));
    expect(items).toContain("Download image");
    expect(commands).toEqual(items);
  });
});

describe("pausing one panel", () => {
  const inPanel = (context: Partial<PanelContextType<PanelConfig>>) => (
    <Providers>
      <PanelContext.Provider
        value={
          {
            id: "Plot!a",
            type: "Plot",
            title: "Plot",
            config: {},
            ...context,
          } as PanelContextType<PanelConfig>
        }
      >
        <PanelActionsDropdown isUnknownPanel={false} />
      </PanelContext.Provider>
    </Providers>
  );
  const holdCommand = () =>
    contributedCommands("Plot!a").find(({ id }) => id === "panel.action.hold");

  afterEach(() => {
    act(() => {
      usePanelTopicsStore.setState({ readers: new Map() });
    });
  });

  it("is offered in the menu and as a command for a panel that reads topics", async () => {
    const user = userEvent.setup();
    const toggleHold = vi.fn();
    usePanelTopicsStore.setState({
      readers: new Map([["subscriber", { panelId: "Plot!a", topics: ["/odom"] }]]),
    });
    const { rerender } = render(inPanel({ toggleHold }));

    await user.click(screen.getByTestId("panel-menu"));
    await user.click(screen.getByRole("menuitem", { name: "Pause this panel" }));
    expect(toggleHold).toHaveBeenCalledTimes(1);

    rerender(inPanel({ toggleHold, hold: { time: { sec: 1, nsec: 0 }, isResuming: false } }));
    expect(holdCommand()?.title).toBe("Resume this panel");
  });

  it("is not offered for a panel that reads none", () => {
    render(inPanel({ toggleHold: vi.fn() }));
    expect(holdCommand()).toBeUndefined();
  });
});
