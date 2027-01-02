/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import type { Mock } from "vitest";

import { MessageEvent } from "@digitalis/suite";
import MockPanelContextProvider from "@digitalis/suite-base/components/MockPanelContextProvider";
import {
  BuiltinPanelExtensionContext,
  PanelExtensionAdapter,
} from "@digitalis/suite-base/components/PanelExtensionAdapter";
import Indicator from "@digitalis/suite-base/panels/Indicator";
import { Indicator as IndicatorPanel } from "@digitalis/suite-base/panels/Indicator/Indicator";
import {
  DEFAULT_CONFIG,
  DEFAULT_FALLBACK_COLOR,
} from "@digitalis/suite-base/panels/Indicator/constants";
import { getMatchingRule } from "@digitalis/suite-base/panels/Indicator/getMatchingRule";
import type * as GetMatchingRule from "@digitalis/suite-base/panels/Indicator/getMatchingRule";
import {
  IndicatorConfig,
  IndicatorProps,
  IndicatorStyle,
} from "@digitalis/suite-base/panels/Indicator/types";
import PanelSetup from "@digitalis/suite-base/test/PanelSetup";
import IndicatorBuilder from "@digitalis/suite-base/testing/builders/IndicatorBuilder";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { showToast } from "@digitalis/suite-base/ui/toast";

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn() }));
vi.mock("./getMatchingRule", () => ({
  getMatchingRule: vi.fn(),
}));

type Setup = {
  configOverride?: Partial<IndicatorConfig>;
  contextOverride?: Partial<BuiltinPanelExtensionContext>;
  matchingRuleOverride?: { color?: string };
};

describe("Indicator Component", () => {
  afterEach(async () => {
    // Unmount here (not in Testing Library's own afterEach) so the errors the panel logs while
    // initializing and unmounting are cleared before the shared console check
    cleanup();
    await act(async () => {});
    (console.error as Mock).mockClear();
    vi.clearAllMocks();
  });

  function setup({ contextOverride, configOverride, matchingRuleOverride }: Setup = {}) {
    const config: IndicatorConfig = {
      ...IndicatorBuilder.config(),
      ...configOverride,
    };

    const props: IndicatorProps = {
      context: {
        initialState: config,
        layout: {
          addPanel: vi.fn(),
        },
        onRender: vi.fn(),
        panelElement: document.createElement("div"),
        saveState: vi.fn(),
        setDefaultPanelTitle: vi.fn(),
        setParameter: vi.fn(),
        setPreviewTime: vi.fn(),
        setSharedPanelState: vi.fn(),
        setVariable: vi.fn(),
        subscribe: vi.fn(),
        subscribeAppSettings: vi.fn(),
        unsubscribeAll: vi.fn(),
        updatePanelSettingsEditor: vi.fn(),
        watch: vi.fn(),
        unstable_subscribeMessageRange: vi.fn(),
        getTopicSchema: vi.fn(),
        getSchema: vi.fn(),
        unstable_fetchAsset: vi.fn(),
        unstable_setMessagePathDropConfig: vi.fn(),
        ...contextOverride,
      },
    };

    const saveConfig = () => {};
    const initPanel = vi.fn();

    const ui: React.ReactElement = (
      <ThemeProvider isDark>
        <MockPanelContextProvider>
          <PanelSetup>
            <PanelExtensionAdapter
              config={DEFAULT_CONFIG}
              saveConfig={saveConfig}
              initPanel={initPanel}
            >
              <Indicator overrideConfig={config} />
            </PanelExtensionAdapter>
          </PanelSetup>
        </MockPanelContextProvider>
      </ThemeProvider>
    );

    const matchingRule = {
      color: "#68e24a",
      label: BasicBuilder.string(),
      ...matchingRuleOverride,
    };
    (getMatchingRule as Mock).mockReturnValue(matchingRule);

    const augmentColor = vi.fn(({ color: { main } }) => ({
      contrastText: `${main}-contrast`,
    }));

    return {
      ...render(ui),
      config,
      matchingRule,
      props,
      user: userEvent.setup(),
      augmentColor,
      saveConfig,
      initPanel,
    };
  }

  it("renders Indicator component", () => {
    const { matchingRule } = setup();

    expect(screen.getByText(matchingRule.label)).toBeTruthy();
  });

  it("renders with custom configuration", () => {
    const customConfig: Partial<IndicatorConfig> = {
      path: BasicBuilder.string(),
      style: "background",
      fallbackColor: "#ff0000",
    };

    const { config } = setup({ configOverride: customConfig });

    expect(config).toMatchObject(customConfig);
  });

  it("renders the default color when the rule and fallback colors are cleared", () => {
    // Clearing an rgb field in the settings stores undefined
    const { matchingRule } = setup({
      configOverride: { style: "background", fallbackColor: undefined },
      matchingRuleOverride: { color: undefined },
    });

    expect(screen.getByText(matchingRule.label)).toBeTruthy();
    // the browser normalizes the hex color, so compare against a probe styled the same way
    const probe = document.createElement("div");
    probe.style.backgroundColor = DEFAULT_FALLBACK_COLOR;
    const indicatorStack = screen.getByTestId("background-indicator").parentElement;
    expect(indicatorStack).toBeInstanceOf(HTMLElement);
    expect(getComputedStyle(indicatorStack ?? document.body).backgroundColor).toBe(
      probe.style.backgroundColor,
    );
  });

  it.each<IndicatorStyle>(["bulb", "background"])(
    "renders with the proper style indicator",
    (style) => {
      const { matchingRule } = setup({
        configOverride: {
          style,
        },
      });

      expect(screen.getByTestId(`${style}-indicator`)).toBeTruthy();
      expect(screen.getByText(matchingRule.label)).toBeTruthy();
    },
  );

  it("pauses at the message that crosses the limit", async () => {
    // GIVEN a panel showing a value below the limit
    const { getMatchingRule: realMatchingRule } =
      await vi.importActual<typeof GetMatchingRule>("./getMatchingRule");
    (getMatchingRule as Mock).mockImplementation(realMatchingRule);
    const context = {
      initialState: {
        path: "/battery.percentage",
        rules: [{ operator: "<", rawValue: "0.2", label: "Low", alertPause: true }],
      },
      saveState: vi.fn(),
      setDefaultPanelTitle: vi.fn(),
      subscribe: vi.fn(),
      unsubscribeAll: vi.fn(),
      panelElement: { checkVisibility: () => false },
      unstable_pausePlayback: vi.fn(() => true),
      unstable_setMessagePathDropConfig: vi.fn(),
      updatePanelSettingsEditor: vi.fn(),
      watch: vi.fn(),
    } as unknown as BuiltinPanelExtensionContext;
    render(<IndicatorPanel context={context} />);
    const show = (currentFrame: MessageEvent[], colorScheme: "dark" | "light" = "dark") => {
      act(() => {
        context.onRender?.({ currentFrame, colorScheme }, () => {});
      });
    };
    const frame = (...values: [sec: number, percentage: number][]): MessageEvent[] =>
      values.map(([sec, percentage]) => ({
        topic: "/battery",
        schemaName: "Battery",
        receiveTime: { sec, nsec: 0 },
        message: { percentage },
        sizeInBytes: 0,
      }));
    show(frame([1, 0.5]));
    expect(context.unstable_pausePlayback).not.toHaveBeenCalled();

    // WHEN the value is low for one message between two renders, which are then drawn again
    const peak = frame([2, 0.4], [3, 0.1], [4, 0.6]);
    show(peak);
    show(peak, "light");

    // THEN
    expect(context.unstable_pausePlayback).toHaveBeenCalledExactlyOnceWith({ sec: 3, nsec: 0 });
    // The panel is behind another one, which doesn't say why it stopped
    expect(showToast).toHaveBeenCalledExactlyOnceWith("Paused at “Low”", { variant: "info" });
  });
});
