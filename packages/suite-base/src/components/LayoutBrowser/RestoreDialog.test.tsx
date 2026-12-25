/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SnackbarProvider } from "notistack";
import type { ReactElement } from "react";

import "@testing-library/jest-dom/vitest";
import {
  DeletedLayout,
  OrganizationLayoutStorage,
} from "@digitalis/suite-base/api/organization/OrganizationLayoutStorage";
import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import { ISO8601Timestamp } from "@digitalis/suite-base/services/ILayoutStorage";
import MockLayoutManager from "@digitalis/suite-base/services/LayoutManager/MockLayoutManager";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

import { OlderVersionsDialog, RecentlyDeletedDialog } from "./RestoreDialog";

const savedAt = "2026-12-24T10:00:00Z" as ISO8601Timestamp;

const deleted: DeletedLayout = {
  id: "deleted" as LayoutID,
  organizationId: "team",
  organizationName: "Team",
  name: "Driving",
  deletedAt: savedAt,
  deletedBy: "Ada",
  versionId: "7",
};

describe("RestoreDialog", () => {
  const manager = new MockLayoutManager();
  const storage = {
    historyDays: 30,
    canDeleteHistory: true,
    eraseDeletedLayout: vi.fn(),
    eraseLayoutVersion: vi.fn(),
    getDeletedLayouts: vi.fn(),
    restoreDeletedLayout: vi.fn(),
    getLayoutVersions: vi.fn(),
    getLayoutVersion: vi.fn(),
  };
  const remote = storage as unknown as OrganizationLayoutStorage;
  const onClose = vi.fn();

  const show = (dialog: ReactElement) =>
    render(
      <SnackbarProvider>
        <LayoutManagerContext.Provider value={manager}>{dialog}</LayoutManagerContext.Provider>
      </SnackbarProvider>,
    );

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("restores a deleted layout, whose first sync may have started too early", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    manager.getLayouts.mockResolvedValueOnce([]);
    manager.getLayouts.mockResolvedValue([
      LayoutBuilder.layout({
        id: deleted.id,
        syncInfo: LayoutBuilder.syncInfo({ status: "tracked" }),
      }),
    ]);
    manager.syncWithRemote.mockResolvedValue(undefined);
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    const row = await screen.findByTestId("restore-row");
    expect(row).toHaveTextContent(/Driving.*Team.*Ada/);
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(storage.restoreDeletedLayout).toHaveBeenCalledWith(deleted);
    expect(manager.syncWithRemote).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Restored “Driving”")).toBeInTheDocument();
  });

  it("says when a restored layout didn't arrive here yet", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    manager.syncWithRemote.mockRejectedValue(new Error("Offline"));
    manager.getLayouts.mockResolvedValue([]);
    manager.getLayout.mockResolvedValue(LayoutBuilder.layout()); // from the server
    vi.spyOn(console, "error").mockImplementation(() => {});
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect(await screen.findByText(/on the server. It appears here after/)).toBeInTheDocument();
  });

  it("stays open with the error when restoring fails", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    storage.restoreDeletedLayout.mockRejectedValue(new Error("No permission"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect(await screen.findByText("No permission")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Restore" })).toBeEnabled();
  });

  it("permanently deletes a deleted layout, but only after asking", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    storage.eraseDeletedLayout.mockResolvedValue(true);
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete permanently" }));
    const question = () => screen.getByRole("dialog", { name: "Permanently delete “Driving”?" });
    fireEvent.click(within(question()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    });
    expect(storage.eraseDeletedLayout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    fireEvent.click(within(question()).getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText(/Nothing to restore/)).toBeInTheDocument();
    expect(storage.eraseDeletedLayout).toHaveBeenCalledWith(deleted);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says that nothing was erased when the layout changed in the meantime", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    storage.eraseDeletedLayout.mockResolvedValue(false);
    vi.spyOn(console, "error").mockImplementation(() => {});
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete permanently" }));
    const question = screen.getByRole("dialog", { name: "Permanently delete “Driving”?" });
    fireEvent.click(within(question).getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText(/Nothing was erased. “Driving” may have/)).toBeInTheDocument();
    expect(screen.getByTestId("restore-row")).toBeInTheDocument();
  });

  it("keeps a version in the list when deleting it fails", async () => {
    const layout = LayoutBuilder.layout();
    storage.getLayoutVersions.mockResolvedValue([
      { id: "1", name: layout.name, savedAt, savedBy: "Ada" },
    ]);
    storage.eraseLayoutVersion.mockRejectedValue(new Error("No permission"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    show(<OlderVersionsDialog layout={layout} storage={remote} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete permanently" }));
    const question = screen.getByRole("dialog", { name: /Permanently delete the version from/ });
    fireEvent.click(within(question).getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText("No permission")).toBeInTheDocument();
    expect(storage.eraseLayoutVersion).toHaveBeenCalledWith(layout.id, "1");
    expect(screen.getByTestId("restore-row")).toBeInTheDocument();
  });

  it("offers no permanent deletion on a server without it", async () => {
    storage.getDeletedLayouts.mockResolvedValue([deleted]);
    const old = { ...storage, canDeleteHistory: false } as unknown as OrganizationLayoutStorage;
    show(<RecentlyDeletedDialog storage={old} onClose={onClose} />);
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete permanently" })).not.toBeInTheDocument();
  });

  it("says when nothing was deleted, and when the list can't be loaded", async () => {
    storage.getDeletedLayouts.mockResolvedValueOnce([]);
    const { unmount } = show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    expect(
      await screen.findByText(/Nothing to restore. Deleted layouts stay here for 30 days/),
    ).toBeInTheDocument();
    unmount();
    storage.getDeletedLayouts.mockRejectedValueOnce(new Error("Offline"));
    show(<RecentlyDeletedDialog storage={remote} onClose={onClose} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  });

  it("restores an older version of a layout", async () => {
    const layout = { ...LayoutBuilder.layout({ name: "New name" }), working: undefined };
    const data = LayoutBuilder.data();
    storage.getLayoutVersions.mockResolvedValue([
      { id: "2", name: "New name", savedAt, savedBy: "Ada" },
      { id: "1", name: "Old name", savedAt, savedBy: "Bob" },
    ]);
    storage.getLayoutVersion.mockResolvedValue({ data, untrusted: true });
    show(<OlderVersionsDialog layout={layout} storage={remote} onClose={onClose} />);
    const rows = await screen.findAllByTestId("restore-row");
    expect(rows[0]).not.toHaveTextContent("New name");
    expect(rows[1]).toHaveTextContent("Saved by Bob as “Old name”");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "Restore" }));
    await waitFor(() => {
      expect(manager.restoreVersion).toHaveBeenCalledWith({ id: layout.id, data, untrusted: true });
    });
    expect(storage.getLayoutVersion).toHaveBeenCalledWith(layout.id, "1");
  });

  it("doesn't restore a version over unsaved changes", async () => {
    const { baseline, ...layout } = LayoutBuilder.layout();
    storage.getLayoutVersions.mockResolvedValue([
      { id: "1", name: layout.name, savedAt, savedBy: "Ada" },
    ]);
    show(
      <OlderVersionsDialog
        layout={{ ...layout, baseline, working: baseline }}
        storage={remote}
        onClose={onClose}
      />,
    );
    expect(await screen.findByText(/Save or revert your changes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeDisabled();
  });
});
