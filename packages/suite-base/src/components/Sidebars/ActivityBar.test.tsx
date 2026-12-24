/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import "@testing-library/jest-dom/vitest";

import { ActivityBar } from "@digitalis/suite-base/components/Sidebars/ActivityBar";
import { SidebarItem } from "@digitalis/suite-base/components/Sidebars/types";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { TopicIcon, WarningIcon } from "@digitalis/theme/src/icons";

const openPreferences = vi.hoisted(() => vi.fn());
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: () => ({ dialogActions: { preferences: { open: openPreferences } } }),
}));

type Key = "topics" | "alerts";

const items = new Map<Key, SidebarItem>([
  ["topics", { title: "Topics", icon: TopicIcon }],
  ["alerts", { title: "Alerts", icon: WarningIcon, badge: { count: 3, color: "error" } }],
]);

function renderBar(selectedKey: Key | undefined) {
  const onSelect = vi.fn();
  render(
    <ThemeProvider isDark>
      <ActivityBar items={items} selectedKey={selectedKey} onSelect={onSelect} />
    </ThemeProvider>,
  );
  return onSelect;
}

describe("ActivityBar", () => {
  it("opens another view, and closes the open one", () => {
    const onSelect = renderBar("topics");

    fireEvent.click(screen.getByRole("button", { name: "Alerts" }));
    expect(onSelect).toHaveBeenLastCalledWith("alerts");

    const open = screen.getByRole("button", { name: "Topics" });
    expect(open).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(open);
    expect(onSelect).toHaveBeenLastCalledWith(undefined);
  });

  it("shows how many alerts there are", () => {
    renderBar(undefined);
    expect(screen.getByTestId("alerts-left")).toHaveTextContent("3");
  });

  it("opens the app's settings", () => {
    renderBar(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(openPreferences).toHaveBeenCalledOnce();
  });
});
