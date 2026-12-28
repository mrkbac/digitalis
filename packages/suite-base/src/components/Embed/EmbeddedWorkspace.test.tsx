/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import type { Mock } from "vitest";
import "@testing-library/jest-dom/vitest";

import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import FakePlayer from "@digitalis/suite-base/components/MessagePipeline/FakePlayer";
import { useAppConfigurationValue } from "@digitalis/suite-base/hooks";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import EmbeddedWorkspace from "./EmbeddedWorkspace";

// Dockview shows no panels without a layout engine: stands in for a panel, which subscribes when it
// mounts.
vi.mock("@digitalis/suite-base/components/PanelLayout", () => ({
  default: function OnePanel() {
    const setSubscriptions = useMessagePipeline((ctx) => ctx.setSubscriptions);
    useEffect(() => {
      setSubscriptions("panel", [{ topic: "/log" }]);
    }, [setSubscriptions]);
    return null;
  },
}));

// The docs pages render this outside the app, so it must bring every context its parts need.
describe("EmbeddedWorkspace", () => {
  it("shows a recording with its playback bar, with no app around it", async () => {
    // Like a file player: initializing, then a 10 s recording.
    const player = new FakePlayer();
    player.setCapabilities([PLAYER_CAPABILITIES.playbackControl]);
    const recording = {
      messages: [],
      totalBytesReceived: 0,
      currentTime: { sec: 0, nsec: 0 },
      startTime: { sec: 0, nsec: 0 },
      endTime: { sec: 10, nsec: 0 },
      isPlaying: false,
      speed: 1,
      lastSeekTime: 0,
      topics: [],
      topicStats: new Map(),
      datatypes: new Map(),
    };
    const setListener = player.setListener.bind(player);
    player.setListener = (listener) => {
      setListener(listener);
      setTimeout(async () => {
        await player.emit({ presence: PlayerPresence.INITIALIZING });
        await player.emit({ activeData: recording });
      });
    };
    render(
      <ThemeProvider isDark={false}>
        <EmbeddedWorkspace
          createPlayer={() => player}
          layout={{ configById: {}, layout: undefined }}
        />
      </ThemeProvider>,
    );
    expect((await screen.findAllByTitle(/play/i)).length).toBeGreaterThan(0);
    // Its controls are not the app's, so the app's command palette doesn't offer them
    expect(contributedCommands()).toEqual([]);

    // The test setup's ResizeObserver calls back synchronously, inside a render.
    const errors = (console.error as Mock).mock.calls.map((call) => String(call[0]));
    expect(errors.filter((message) => !message.includes("flushSync"))).toEqual([]);
    (console.error as Mock).mockClear();
  });

  it("keeps the panels' topics when a live connection starts its session", async () => {
    const player = new FakePlayer();
    render(
      <ThemeProvider isDark={false}>
        <EmbeddedWorkspace
          createPlayer={() => player}
          layout={{ configById: {}, layout: undefined }}
        />
      </ThemeProvider>,
    );
    const topics = () => player.subscriptions.map(({ topic }) => topic);
    await act(async () => {
      await player.emit({ playerId: "connecting" });
    });
    await waitFor(() => {
      expect(topics()).toEqual(["/log"]);
    });

    player.subscriptions = [];
    await act(async () => {
      await player.emit({ playerId: "session" });
    });
    await waitFor(() => {
      expect(topics()).toEqual(["/log"]);
    });
    (console.error as Mock).mockClear();
  });

  it("lets its controls see each other's setting changes", async () => {
    // e.g. the timeline preview menu and the scrubber each read the preview topic setting.
    let setSetting: ((value?: string) => Promise<void>) | undefined;
    function Writer() {
      setSetting = useAppConfigurationValue<string>("test.key")[1];
      return null;
    }
    function Reader() {
      const [value] = useAppConfigurationValue<string>("test.key");
      return <span data-testid="reader">{value ?? "unset"}</span>;
    }
    render(
      <ThemeProvider isDark={false}>
        <EmbeddedWorkspace
          createPlayer={async () => undefined}
          layout={{ configById: {}, layout: undefined }}
        >
          <Writer />
          <Reader />
        </EmbeddedWorkspace>
      </ThemeProvider>,
    );
    expect(screen.getByTestId("reader").textContent).toBe("unset");
    await act(async () => {
      await setSetting!("off");
    });
    expect(screen.getByTestId("reader").textContent).toBe("off");
    (console.error as Mock).mockClear();
  });
});
