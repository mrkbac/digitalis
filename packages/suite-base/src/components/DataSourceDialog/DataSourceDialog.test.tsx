// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";

import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { DataSourceDialog } from "./DataSourceDialog";

const close = vi.fn();
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@digitalis/suite-base/context/PlayerSelectionContext", () => ({
  usePlayerSelection: vi.fn(),
}));
vi.mock("@digitalis/suite-base/context/Workspace/WorkspaceContext", () => ({
  useWorkspaceStore: () => ({ item: "start", catalogUrl: undefined }),
}));
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions", () => ({
  useWorkspaceActions: () => ({ dialogActions: { dataSource: { close, open: vi.fn() } } }),
}));
vi.mock("./Start", () => ({ default: () => <div>start page</div> }));

function pressEscape() {
  render(
    <ThemeProvider isDark>
      <DataSourceDialog />
    </ThemeProvider>,
  );
  fireEvent.keyDown(screen.getByText("start page"), { key: "Escape" });
}

describe("DataSourceDialog Escape", () => {
  beforeEach(() => {
    close.mockClear();
  });

  it("stays on the Open screen without a source", () => {
    vi.mocked(usePlayerSelection).mockReturnValue({ selectedSource: undefined } as never);
    pressEscape();
    expect(close).not.toHaveBeenCalled();
  });

  it("goes back to the workspace with a source open", () => {
    vi.mocked(usePlayerSelection).mockReturnValue({ selectedSource: { id: "x" } } as never);
    pressEscape();
    expect(close).toHaveBeenCalledOnce();
  });
});
