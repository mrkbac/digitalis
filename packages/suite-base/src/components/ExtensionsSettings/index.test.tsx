/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useTranslation } from "react-i18next";
import "@testing-library/jest-dom/vitest";
import type { Mock } from "vitest";

import { AsyncState } from "@digitalis/hooks";
import useExtensionSettings from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionSettings";
import { UseExtensionSettingsHook } from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";
import ExtensionBuilder from "@digitalis/suite-base/testing/builders/ExtensionBuilder";

import ExtensionsSettings from "./index";

vi.mock("@digitalis/suite-base/context/ExtensionCatalogContext", () => ({
  useExtensionCatalog: vi.fn(),
}));

vi.mock("@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionSettings");
vi.mock("react-i18next");

vi.mock("@digitalis/suite-base/components/ExtensionDetails", () => ({
  ExtensionDetails: ({ extension, onClose }: any) => {
    return (
      <div data-testid="mock-extension-details">
        <p>{extension.name}</p>
        <button data-testid="mockCloseExtension" onClick={onClose}>
          Close
        </button>
      </div>
    );
  },
}));

const directory = vi.hoisted((): { loader: unknown } => ({ loader: undefined }));
vi.mock("./hooks/useDirectoryExtensions", () => ({
  useDirectoryExtensions: () => ({
    directoryLoader: directory.loader,
    directoryError: undefined,
    directoryBusy: false,
    updateDirectories: vi.fn(),
  }),
}));

describe("ExtensionsSettings", () => {
  const mockSetUndebouncedFilterText = vi.fn();
  const mockRefreshMarketplaceEntries = vi.fn();

  const entry = (id: string, name: string) =>
    ExtensionBuilder.extensionMarketplaceDetail({ id, name });

  function setUpHook(props?: Partial<UseExtensionSettingsHook>) {
    (useExtensionSettings as Mock).mockReturnValue({
      setUndebouncedFilterText: mockSetUndebouncedFilterText,
      marketplaceEntries: { error: undefined },
      refreshMarketplaceEntries: mockRefreshMarketplaceEntries,
      undebouncedFilterText: "",
      installedGroups: [
        {
          namespace: "local",
          entries: [entry("1", "Extension")],
        },
        { namespace: "org", entries: [entry("2", "Organization extension")] },
      ],
      availableEntries: [entry("3", "Marketplace extension")],
      debouncedFilterText: "",
      ...props,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    directory.loader = undefined;
    setUpHook();

    (useTranslation as Mock).mockReturnValue({
      t: (key: string) => key,
    });
  });

  it("renders the search bar and three extension lists", () => {
    render(<ExtensionsSettings />);

    expect(screen.getByTestId("SearchBarComponent")).toBeInTheDocument();

    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["installed 1", "fromOrganization 1", "available 1"]);
  });

  it.each([
    { debouncedFilterText: "nothing like it", message: "noExtensionsFound" },
    { debouncedFilterText: "", message: "noExtensionsAvailable" },
  ])("says $message instead of showing empty lists", ({ debouncedFilterText, message }) => {
    setUpHook({
      installedGroups: [],
      availableEntries: [],
      debouncedFilterText,
      marketplaceEntries: { loading: false, value: [] },
    });
    render(<ExtensionsSettings />);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
  });

  it("offers to reload folders only when one is loaded", () => {
    const loader = { loadExtensionFromDirectory: vi.fn(), directoryCount: 0 };
    directory.loader = loader;
    const { rerender } = render(<ExtensionsSettings />);
    expect(screen.getByRole("button", { name: "loadExtensionFolder" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "reloadExtensionFolders" })).toBeNull();

    loader.directoryCount = 1;
    rerender(<ExtensionsSettings />);
    expect(screen.getByRole("button", { name: "reloadExtensionFolders" })).toBeInTheDocument();
  });

  it("keeps a running install when a search hides its extension for a while", async () => {
    const installExtensions = vi.fn();
    (useExtensionCatalog as Mock).mockImplementation((selector) =>
      selector({ installedExtensions: [], installExtensions }),
    );
    // A download that never ends
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => await new Promise(() => {})),
    );
    const available = [entry("3", "Marketplace extension")];
    setUpHook({ installedGroups: [], availableEntries: available });
    const { rerender } = render(<ExtensionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));

    setUpHook({ installedGroups: [], availableEntries: [], debouncedFilterText: "other" });
    rerender(<ExtensionsSettings />);
    expect(screen.queryByText("Marketplace extension")).not.toBeInTheDocument();
    setUpHook({ installedGroups: [], availableEntries: available });
    rerender(<ExtensionsSettings />);

    expect(screen.getByRole("button", { name: "Installing..." })).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it("handles search bar input", async () => {
    render(<ExtensionsSettings />);

    const searchInput = screen.getByPlaceholderText("searchExtensions");
    await userEvent.type(searchInput, "test");

    expect(mockSetUndebouncedFilterText).toHaveBeenCalledWith("t");
    expect(mockSetUndebouncedFilterText).toHaveBeenCalledWith("e");
    expect(mockSetUndebouncedFilterText).toHaveBeenCalledWith("s");
    expect(mockSetUndebouncedFilterText).toHaveBeenCalledWith("t");
  });

  it("should clear text when onClose() is called", async () => {
    setUpHook({ debouncedFilterText: BasicBuilder.string() });
    render(<ExtensionsSettings />);

    const clearSearchButton = screen.getByTestId("CloseIcon");
    await userEvent.click(clearSearchButton);

    expect(mockSetUndebouncedFilterText).toHaveBeenCalledWith("");
  });

  it("displays an error alert when marketplaceEntries.error is set", () => {
    setUpHook({
      marketplaceEntries: { error: true } as unknown as AsyncState<ExtensionMarketplaceDetail[]>,
    });

    render(<ExtensionsSettings />);

    expect(screen.getByText("failedToRetrieveMarketplaceExtensions")).toBeInTheDocument();

    const retryButton = screen.getByText("Retry");
    fireEvent.click(retryButton);

    expect(mockRefreshMarketplaceEntries).toHaveBeenCalledTimes(1);
  });

  it("should render ExtensionDetails component if focusedExtension is defined and close it", async () => {
    render(<ExtensionsSettings />);
    const listItem = screen.getByText("Extension");

    await userEvent.click(listItem);
    expect(screen.queryByTestId("mock-extension-details")).toBeInTheDocument();

    const closeExtensionButton = screen.getByTestId("mockCloseExtension");
    await userEvent.click(closeExtensionButton);
    expect(screen.queryByTestId("mock-extension-details")).not.toBeInTheDocument();
  });
});
