/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";

import { BasicBuilder } from "@lichtblick/test-builders";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useSnackbar } from "notistack";
import type { Mock } from "vitest";

import { ExtensionDetails } from "@digitalis/suite-base/components/ExtensionDetails";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import {
  ExtensionMarketplaceDetail,
  useExtensionMarketplace,
} from "@digitalis/suite-base/context/ExtensionMarketplaceContext";
import ExtensionBuilder from "@digitalis/suite-base/testing/builders/ExtensionBuilder";

vi.mock("notistack", () => ({
  useSnackbar: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/ExtensionCatalogContext", () => ({
  useExtensionCatalog: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/ExtensionMarketplaceContext", () => ({
  useExtensionMarketplace: vi.fn(),
}));

describe("ExtensionDetails Component", () => {
  const mockEnqueueSnackbar = vi.fn();
  const mockInstallExtensions = vi.fn();
  const mockUninstallExtension = vi.fn();
  const mockGetMarkdown = vi.fn();

  const mockExtension: ExtensionMarketplaceDetail = ExtensionBuilder.extensionMarketplaceDetail({
    namespace: "local",
  });

  beforeEach(() => {
    (useSnackbar as Mock).mockReturnValue({ enqueueSnackbar: mockEnqueueSnackbar });
    (useExtensionCatalog as Mock).mockImplementation((selector) => {
      const mockExtensionCatalog = {
        installExtensions: mockInstallExtensions,
        uninstallExtension: mockUninstallExtension,
        refreshExtensions: vi.fn(),
        installedExtensions: [],
        installedPanels: {},
        installedMessageConverters: [],
        installedTopicAliasFunctions: {},
        panelSettings: {},
      };
      return selector(mockExtensionCatalog);
    });
    (useExtensionMarketplace as Mock).mockReturnValue({
      getMarkdown: mockGetMarkdown,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it("renders the extension details correctly", () => {
    render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={false} />);
    expect(screen.getByText(new RegExp(mockExtension.name, "i"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`v${mockExtension.version}`, "i"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(mockExtension.license, "i"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(mockExtension.publisher, "i"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(mockExtension.description, "i"))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`${mockExtension.size}`, "i"))).toBeInTheDocument();
    expect(screen.getByText("README")).toBeInTheDocument();
    expect(screen.getByText("CHANGELOG")).toBeInTheDocument();
  });

  it("hides the version label when the extension has no version", () => {
    // Given
    const extension = { ...mockExtension, version: "" };
    // When
    render(<ExtensionDetails extension={extension} onClose={() => {}} installed={true} />);
    // Then
    expect(screen.queryByText(/^v$/)).not.toBeInTheDocument();
  });

  it("calls onClose when the back button is clicked", () => {
    const mockOnClose = vi.fn();
    render(<ExtensionDetails extension={mockExtension} onClose={mockOnClose} installed={false} />);

    const backButton = screen.getByText("Back");
    fireEvent.click(backButton);

    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  describe("installing and documentation", () => {
    /** Serves `data` as the extension's download. */
    function mockDownload(data: Uint8Array<ArrayBuffer>, contentType = "application/octet-stream") {
      return vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response(data, { headers: { "Content-Type": contentType } }));
    }
    const file = new TextEncoder().encode("abc");
    // SHA-256 of "abc", from FIPS 180-2
    const sha256sum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    it("installs a marketplace extension", async () => {
      const fetchMock = mockDownload(file);
      mockInstallExtensions.mockResolvedValue([{ success: true }]);
      const extension = { ...mockExtension, id: "a.b c", sha256sum };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={false} />);

      fireEvent.click(screen.getByText("Install"));

      expect(await screen.findByText("Uninstall")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith("/marketplace-extension?id=a.b%20c");
      expect(mockInstallExtensions).toHaveBeenCalledWith("local", [{ buffer: expect.anything() }]);
      const [{ buffer }] = mockInstallExtensions.mock.calls[0]![1] as [{ buffer: Uint8Array }];
      expect(new TextDecoder().decode(buffer)).toBe("abc");
    });

    it("installs an extension whose stored ID differs only in case and spacing", async () => {
      mockDownload(file);
      mockInstallExtensions.mockResolvedValue([
        { success: true, info: { id: "Daniel Clapp.thing" } },
      ]);
      const extension = { ...mockExtension, id: "danielclapp.thing", sha256sum };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={false} />);

      fireEvent.click(screen.getByText("Install"));

      expect(await screen.findByText("Uninstall")).toBeInTheDocument();
      expect(mockUninstallExtension).not.toHaveBeenCalled();
    });

    it("removes a download that turns out to be a different extension", async () => {
      mockDownload(file);
      mockInstallExtensions.mockResolvedValue([{ success: true, info: { id: "other.thing" } }]);
      const extension = { ...mockExtension, id: "a.thing", sha256sum };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={false} />);

      fireEvent.click(screen.getByText("Install"));

      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
          expect.stringMatching(/different extension \(other\.thing\)/),
          { variant: "error" },
        );
      });
      expect(mockUninstallExtension).toHaveBeenCalledWith("local", "other.thing");
      expect(screen.getByText("Install")).toBeInTheDocument();
    });

    it("uninstalls by the stored ID", async () => {
      (useExtensionCatalog as Mock).mockImplementation((selector) =>
        selector({
          uninstallExtension: mockUninstallExtension,
          installedExtensions: [{ id: "Daniel Clapp.thing", namespace: "local" }],
        }),
      );
      const extension = { ...mockExtension, id: "danielclapp.thing" };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={true} />);

      fireEvent.click(screen.getByText("Uninstall"));

      await waitFor(() => {
        expect(mockUninstallExtension).toHaveBeenCalledWith("local", "Daniel Clapp.thing");
      });
    });

    it.each([
      ["a changed file", "application/octet-stream", "0".repeat(64), /checksum/],
      ["a server without the download function", "text/html", sha256sum, /drop it on the app/],
    ])("doesn't install %s", async (_name, contentType, expectedSum, message) => {
      mockDownload(file, contentType);
      const extension = { ...mockExtension, sha256sum: expectedSum };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={false} />);

      fireEvent.click(screen.getByText("Install"));

      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(expect.stringMatching(message), {
          variant: "error",
        });
      });
      expect(mockInstallExtensions).not.toHaveBeenCalled();
      expect(screen.getByText("Install")).toBeInTheDocument();
    });

    it("reports a failed install", async () => {
      mockDownload(file);
      mockInstallExtensions.mockResolvedValue([{ success: false, error: new Error("Broken") }]);
      const extension = { ...mockExtension, sha256sum };
      render(<ExtensionDetails extension={extension} onClose={() => {}} installed={false} />);

      fireEvent.click(screen.getByText("Install"));

      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(`Failed to install ${extension.name}`, {
          variant: "error",
        });
      });
      expect(screen.getByText("Install")).toBeInTheDocument();
    });

    it("displays readme correctly", async () => {
      const readmeContent = BasicBuilder.string();
      mockExtension.readme = readmeContent;

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);
      const readmeButton = screen.getByRole("tab", {
        name: /readme/i,
      });

      fireEvent.click(readmeButton);
      await waitFor(() => {
        expect(screen.getByText(readmeContent)).toBeInTheDocument();
      });
    });

    it("displays message indicating readme is not found when readme is undefined", async () => {
      mockExtension.readme = undefined;

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);
      const readmeButton = screen.getByRole("tab", {
        name: /readme/i,
      });

      fireEvent.click(readmeButton);
      await waitFor(() => {
        expect(screen.getByText(/No readme found/i)).toBeInTheDocument();
      });
    });

    it("displays changelog correctly", async () => {
      const changelogContent = BasicBuilder.string();
      mockExtension.changelog = changelogContent;

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);
      const changelogButton = screen.getByRole("tab", {
        name: /changelog/i,
      });

      fireEvent.click(changelogButton);
      await waitFor(() => {
        expect(screen.getByText(changelogContent)).toBeInTheDocument();
      });
    });

    it("displays message indicating changelog is not found when changelog is undefined", async () => {
      mockExtension.changelog = undefined;

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);
      const changelogButton = screen.getByRole("tab", {
        name: /changelog/i,
      });

      fireEvent.click(changelogButton);
      await waitFor(() => {
        expect(screen.getByText(/No changelog found/i)).toBeInTheDocument();
      });
    });

    it("hides install button when foxe URL is undefined", async () => {
      const extensionWithoutFoxe = { ...mockExtension, foxe: undefined };

      render(
        <ExtensionDetails extension={extensionWithoutFoxe} onClose={() => {}} installed={false} />,
      );

      const installButton = screen.queryByText("Install");
      expect(installButton).not.toBeInTheDocument();
    });
  });

  describe("uninstall process", () => {
    it("handles the uninstall process successfully", async () => {
      mockUninstallExtension.mockResolvedValue(undefined);

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);

      const uninstallButton = screen.getByText("Uninstall");
      fireEvent.click(uninstallButton);

      await waitFor(() => {
        expect(mockUninstallExtension).toHaveBeenCalledWith(
          mockExtension.namespace,
          mockExtension.id,
        );
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
          `${mockExtension.name} uninstalled successfully`,
          { variant: "success" },
        );
      });
    });

    it("uses 'local' namespace when extension.namespace is undefined", async () => {
      mockUninstallExtension.mockResolvedValue(undefined);

      const extensionWithoutNamespace = { ...mockExtension, namespace: undefined };

      render(
        <ExtensionDetails
          extension={extensionWithoutNamespace}
          onClose={() => {}}
          installed={true}
        />,
      );

      const uninstallButton = screen.getByText("Uninstall");
      fireEvent.click(uninstallButton);

      await waitFor(() => {
        expect(mockUninstallExtension).toHaveBeenCalledWith("local", mockExtension.id);
      });
    });

    it("displays an error message when the uninstall process fails", async () => {
      mockUninstallExtension.mockRejectedValue(new Error("Uninstall failed"));

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);

      const uninstallButton = screen.getByText("Uninstall");
      fireEvent.click(uninstallButton);

      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith("Uninstall failed", { variant: "error" });
      });
    });

    it("displays fallback error message when uninstall fails with non-Error object", async () => {
      mockUninstallExtension.mockRejectedValue("String error");

      render(<ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />);

      const uninstallButton = screen.getByText("Uninstall");
      fireEvent.click(uninstallButton);

      await waitFor(() => {
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith("Failed to uninstall extension", {
          variant: "error",
        });
      });
    });

    it("still reports a completed uninstall after the component unmounts", async () => {
      mockUninstallExtension.mockImplementation(
        async () => await new Promise((resolve) => setTimeout(resolve, 300)),
      );

      const { unmount } = render(
        <ExtensionDetails extension={mockExtension} onClose={() => {}} installed={true} />,
      );

      const uninstallButton = screen.getByText("Uninstall");
      fireEvent.click(uninstallButton);

      // Unmount before the async operation completes
      unmount();

      await waitFor(() => {
        expect(mockUninstallExtension).toHaveBeenCalled();
      });
      await mockUninstallExtension.mock.results[0]?.value;

      // The uninstall finished, so it is still announced
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        `${mockExtension.name} uninstalled successfully`,
        { variant: "success" },
      );
    });
  });
});
