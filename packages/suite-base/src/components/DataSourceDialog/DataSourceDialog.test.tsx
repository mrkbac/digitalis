// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { DataSourceDialog } from "./DataSourceDialog";

const close = vi.fn();
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let hasPlayer = false;
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: () => hasPlayer,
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

  it("stays on the Open screen without an open player", () => {
    hasPlayer = false;
    pressEscape();
    expect(close).not.toHaveBeenCalled();
  });

  it("goes back to the workspace with a player open", () => {
    hasPlayer = true;
    pressEscape();
    expect(close).toHaveBeenCalledOnce();
  });
});
