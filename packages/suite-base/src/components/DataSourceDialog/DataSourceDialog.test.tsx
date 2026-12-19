// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { DataSourceDialog } from "./DataSourceDialog";

const close = vi.fn();
const open = vi.fn();
const view = { item: "start" };
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@digitalis/suite-base/context/Workspace/WorkspaceContext", () => ({
  useWorkspaceStore: () => ({ item: view.item, catalogUrl: undefined }),
}));
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: () => ({ dialogActions: { dataSource: { close, open } } }),
}));
vi.mock("./Start", () => ({ default: () => <div>start page</div> }));
vi.mock("./CatalogUrlView", () => ({ CatalogUrlView: () => <div>sample catalog</div> }));

function renderDialog(presence: PlayerPresence) {
  return render(
    <ThemeProvider isDark>
      <MockMessagePipelineProvider presence={presence}>
        <DataSourceDialog />
      </MockMessagePipelineProvider>
    </ThemeProvider>,
  );
}

/** A phone: every media query of the narrow-window hook matches. */
function stubNarrowWindow(): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function pressEscape(presence: PlayerPresence) {
  renderDialog(presence);
  fireEvent.keyDown(screen.getByText("start page"), { key: "Escape" });
}

describe("DataSourceDialog Escape", () => {
  beforeEach(() => {
    close.mockClear();
  });

  it("stays on the Open screen without an open player", () => {
    pressEscape(PlayerPresence.NOT_PRESENT);
    expect(close).not.toHaveBeenCalled();
  });

  it("goes back to the workspace with a player open", () => {
    pressEscape(PlayerPresence.PRESENT);
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("DataSourceDialog Back in a narrow window", () => {
  beforeEach(() => {
    close.mockClear();
    open.mockClear();
    view.item = "start";
    stubNarrowWindow();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("goes back to the open source, as Escape does", async () => {
    const entries = window.history.length;
    renderDialog(PlayerPresence.PRESENT);
    expect(window.history.length).toBe(entries + 1);
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(close).toHaveBeenCalledOnce();
    });
  });

  it("adds no history entry without an open source: Back leaves as before", () => {
    const entries = window.history.length;
    renderDialog(PlayerPresence.NOT_PRESENT);
    expect(window.history.length).toBe(entries);
  });

  it("returns from the sample catalog to the start view", async () => {
    view.item = "demo";
    renderDialog(PlayerPresence.NOT_PRESENT);
    screen.getByText("sample catalog");
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith("start");
    });
    expect(close).not.toHaveBeenCalled();
  });
});
