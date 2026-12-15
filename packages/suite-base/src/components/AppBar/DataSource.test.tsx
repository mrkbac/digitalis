/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { useOneOffPanels } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerPresence } from "@digitalis/suite-base/players/types";

import { DataSource } from "./DataSource";

vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: () => ({ closeSource: vi.fn() }),
}));
vi.mock("@digitalis/suite-base/components/PlayerStatus/PlayerStatusPill", () => ({
  PlayerStatusPill: () => undefined,
}));
vi.mock("@digitalis/suite-base/hooks/useShareLink", () => ({
  useShareLink: () => ({ availability: "link", copyLink: vi.fn() }),
}));
vi.mock("./EndTimestamp", () => ({ EndTimestamp: () => undefined }));

describe("DataSource", () => {
  it("treats a seekable live-history connection as live", () => {
    render(
      <MockMessagePipelineProvider
        name="ws://localhost:8765"
        presence={PlayerPresence.PRESENT}
        capabilities={[PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory]}
        seekPlayback={() => {}}
      >
        <DataSource />
      </MockMessagePipelineProvider>,
    );
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
  });

  it("offers copy link, download and info for a remote file", () => {
    const url = "https://example.com/data/example.mcap";
    render(
      <MockMessagePipelineProvider
        name="example.mcap"
        presence={PlayerPresence.PRESENT}
        urlState={{ sourceId: "remote-file", parameters: { url } }}
      >
        <DataSource />
      </MockMessagePipelineProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Data source actions" }));
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Download" }).getAttribute("href")).toBe(url);
    expect(screen.getByRole("menuitem", { name: "View data source info" })).toBeTruthy();
  });
  it("opens the source info panel one-off from the source name", () => {
    render(
      <MockMessagePipelineProvider name="example.mcap" presence={PlayerPresence.PRESENT}>
        <DataSource />
      </MockMessagePipelineProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View data source info: example.mcap" }));
    expect(useOneOffPanels.getState().open?.type).toBe("SourceInfo");
  });
  it("names each download by its file, without the query string", () => {
    const urls = ["https://example.com/a.mcap?sig=1", "https://example.com/my%20b.mcap"];
    render(
      <MockMessagePipelineProvider
        name="example.mcap"
        presence={PlayerPresence.PRESENT}
        urlState={{ sourceId: "remote-file", parameters: { urls } }}
      >
        <DataSource />
      </MockMessagePipelineProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Data source actions" }));
    expect(screen.getByRole("menuitem", { name: "Download a.mcap" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Download my b.mcap" })).toBeTruthy();
  });
});
