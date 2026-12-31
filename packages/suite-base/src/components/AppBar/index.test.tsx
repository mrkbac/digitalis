/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AppSetting } from "@digitalis/suite-base/AppSetting";
import { useCommandPaletteStore } from "@digitalis/suite-base/components/CommandPalette/CommandPaletteHost";
import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import MultiProvider from "@digitalis/suite-base/components/MultiProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import {
  OrganizationProvider,
  type OrganizationState,
} from "@digitalis/suite-base/context/OrganizationContext";
import PlayerSelectionContext, {
  type IDataSourceFactory,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { initI18n } from "@digitalis/suite-base/i18n";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import MockLayoutManager from "@digitalis/suite-base/services/LayoutManager/MockLayoutManager";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { MenuItem } from "@digitalis/suite-base/ui";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { AppBar } from ".";

vi.mock("@digitalis/suite-base/hooks/useNarrowWindow", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNarrowWindow: vi.fn(() => false),
}));

function Wrapper({
  children,
  presence,
  openScreen = false,
  settings,
}: React.PropsWithChildren<{
  presence?: PlayerPresence;
  openScreen?: boolean;
  settings?: Parameters<typeof makeMockAppConfiguration>[0];
}>): React.JSX.Element {
  const appConfiguration = makeMockAppConfiguration(settings);
  const providers = [
    /* eslint-disable react/jsx-key */
    <ThemeProvider isDark />,
    <WorkspaceContextProvider
      initialState={{
        dialogs: {
          dataSource: { activeDataSource: undefined, item: "start", open: openScreen },
          preferences: { initialTab: undefined, open: false },
        },
      }}
    />,
    <AppConfigurationContext.Provider value={appConfiguration} />,
    <TimelineInteractionStateProvider />,
    <MockMessagePipelineProvider name="example.mcap" presence={presence} />,
    <MockCurrentLayoutProvider />,
    <EventsProvider />,
    <LayoutManagerContext.Provider value={new MockLayoutManager()} />,
    /* eslint-enable react/jsx-key */
  ];
  return <MultiProvider providers={providers}>{children}</MultiProvider>;
}

describe("<AppBar />", () => {
  beforeAll(async () => {
    await initI18n();
  });
  it.each<OrganizationState>([
    { status: "disabled" },
    { status: "loading" },
    { status: "unauthenticated", login: async () => {} },
  ])("opens transport account actions when the organization is $status", async (organization) => {
    const user = userEvent.setup();
    const action = vi.fn();
    const accountSource: IDataSourceFactory = {
      id: "account-source",
      displayName: "Account source",
      type: "connection",
      hidden: true,
      initialize: () => undefined,
      AccountMenuItems: ({ onClose }) => (
        <>
          <MenuItem>First action</MenuItem>
          <MenuItem
            onClick={() => {
              action();
              onClose();
            }}
          >
            Second action
          </MenuItem>
        </>
      ),
    };
    function WithSource(): React.JSX.Element {
      const selection = usePlayerSelection();
      return (
        <PlayerSelectionContext.Provider
          value={{ ...selection, availableSources: [accountSource] }}
        >
          <OrganizationProvider value={organization}>
            <AppBar />
          </OrganizationProvider>
        </PlayerSelectionContext.Provider>
      );
    }
    render(
      <Wrapper>
        <WithSource />
      </Wrapper>,
    );
    await user.click(screen.getByRole("button", { name: "User profile menu button" }));
    const first = await screen.findByRole("menuitem", { name: "First action" });
    const initial =
      organization.status === "unauthenticated"
        ? screen.getByRole("menuitem", { name: "Sign in to server" })
        : first;
    expect(document.activeElement).toBe(initial);
    if (initial !== first) {
      await user.keyboard("{ArrowDown}");
    }
    expect(document.activeElement).toBe(first);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(action).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  it("keeps the server-only account login label", async () => {
    const login = vi.fn(async () => {});
    const user = userEvent.setup();
    render(
      <Wrapper>
        <OrganizationProvider value={{ status: "unauthenticated", login }}>
          <AppBar />
        </OrganizationProvider>
      </Wrapper>,
    );
    await user.click(screen.getByRole("button", { name: "User profile menu button" }));
    await user.click(screen.getByRole("menuitem", { name: "Log in" }));
    expect(login).toHaveBeenCalledOnce();
  });

  it.each([
    { settings: undefined, count: 0 },
    { settings: [[AppSetting.ENABLE_MEMORY_USE_INDICATOR, true]] as [string, boolean][], count: 1 },
  ])(
    "shows the performance graph only when it is turned on ($count)",
    async ({ settings, count }) => {
      render(
        <Wrapper settings={settings}>
          <OrganizationProvider value={{ status: "disabled" }}>
            <AppBar />
          </OrganizationProvider>
        </Wrapper>,
      );
      await act(async () => {
        await import("@digitalis/suite-base/components/PerformanceIndicator");
      });
      expect(screen.queryAllByTestId("perf-indicator")).toHaveLength(count);
    },
  );

  it("opens the command palette from the middle of the bar", async () => {
    render(
      <Wrapper presence={PlayerPresence.NOT_PRESENT}>
        <OrganizationProvider value={{ status: "disabled" }}>
          <AppBar />
        </OrganizationProvider>
      </Wrapper>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: /^Search or run a command/ }));
    expect(useCommandPaletteStore.getState().open).toBe(true);
    useCommandPaletteStore.getState().hide();
  });

  describe("logo", () => {
    afterEach(() => {
      vi.mocked(useNarrowWindow).mockReturnValue(false);
    });

    it.each([
      { size: "narrow", source: "the Open screen", narrow: true, inMenuButton: true, logos: 1 },
      { size: "wide", source: "the Open screen", narrow: false, inMenuButton: true, logos: 1 },
      // As at the start with a link, whose source is still to come: a name would push the buttons
      { size: "wide", source: "no source yet", narrow: false, inMenuButton: false, logos: 0 },
      { size: "narrow", source: "a source", narrow: true, inMenuButton: false, logos: 0 },
    ])(
      "shows the name $logos time(s) in a $size window with $source",
      async ({ source, narrow, inMenuButton, logos }) => {
        vi.mocked(useNarrowWindow).mockReturnValue(narrow);
        render(
          <Wrapper
            presence={source === "a source" ? PlayerPresence.PRESENT : PlayerPresence.NOT_PRESENT}
            openScreen={source === "the Open screen"}
          >
            <OrganizationProvider value={{ status: "disabled" }}>
              <AppBar />
            </OrganizationProvider>
          </Wrapper>,
        );
        const names = [...document.querySelectorAll("svg text")];
        expect(names).toHaveLength(logos);
        const menuButton = screen.getByRole("button", { name: "Menu" });
        expect(names.some((name) => menuButton.contains(name))).toBe(inMenuButton);

        await userEvent.setup().click(menuButton);
        expect(await screen.findByRole("menuitem", { name: /Settings/ })).toBeTruthy();
      },
    );
  });
});
