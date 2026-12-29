/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerPresence } from "@digitalis/suite-base/players/types";

import { ConnectionBadge } from "./ConnectionBadge";

type Source = { presence: PlayerPresence; isRecording?: boolean; noActiveData?: boolean };

const badge = ({ presence, isRecording = false, noActiveData }: Source) => (
  <MockMessagePipelineProvider
    presence={presence}
    capabilities={isRecording ? [PLAYER_CAPABILITIES.playbackControl] : []}
    noActiveData={noActiveData}
  >
    <ConnectionBadge />
  </MockMessagePipelineProvider>
);

describe("ConnectionBadge", () => {
  const setAppBadge = vi.fn(async () => {});
  const clearAppBadge = vi.fn(async () => {});

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, { setAppBadge, clearAppBadge });
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
  });

  it("marks the icon while a live connection is lost", () => {
    const { rerender } = render(badge({ presence: PlayerPresence.PRESENT }));
    expect(setAppBadge).not.toHaveBeenCalled();
    rerender(badge({ presence: PlayerPresence.RECONNECTING }));
    expect(setAppBadge).toHaveBeenCalledTimes(1);
    expect(clearAppBadge).not.toHaveBeenCalled();
    rerender(badge({ presence: PlayerPresence.PRESENT }));
    expect(clearAppBadge).toHaveBeenCalledTimes(1);
  });

  it.each(["focus", "pagehide"])("clears the icon on %s", (event) => {
    render(badge({ presence: PlayerPresence.ERROR }));
    expect(setAppBadge).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event(event));
    expect(clearAppBadge).toHaveBeenCalledTimes(1);
  });

  it("stays quiet while the user looks at the app", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    render(badge({ presence: PlayerPresence.RECONNECTING }));
    expect(setAppBadge).not.toHaveBeenCalled();
  });

  it.each([
    { presence: PlayerPresence.RECONNECTING, noActiveData: true },
    { presence: PlayerPresence.ERROR, isRecording: true },
  ])("ignores a source that had no connection to lose: %o", (source) => {
    render(badge(source));
    expect(setAppBadge).not.toHaveBeenCalled();
  });
});
