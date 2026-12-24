/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, renderHook } from "@testing-library/react";
import { useSnackbar } from "notistack";
import type { Mock } from "vitest";

import {
  ExtensionData,
  InstallExtensionsResult,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";

import { useInstallingExtensionsState } from "./useInstallingExtensionsState";

const mockSetInstallingProgress = vi.fn();
const mockInstallExtensions = vi.fn();
const mockStore = {
  setInstallingProgress: mockSetInstallingProgress,
  installingProgress: { installed: 0, total: 0, inProgress: false },
};

vi.mock("@digitalis/suite-base/hooks/useInstallingExtensionsStore", async () => ({
  ...(await vi.importActual("@digitalis/suite-base/hooks/useInstallingExtensionsStore")),
  useInstallingExtensionsStore: (selector: any) => selector(mockStore),
}));

vi.mock("@digitalis/suite-base/context/ExtensionCatalogContext", async () => ({
  ...(await vi.importActual("@digitalis/suite-base/context/ExtensionCatalogContext")),
  useExtensionCatalog: (selector: any) =>
    selector({
      installExtensions: mockInstallExtensions,
    }),
}));

vi.mock("notistack", () => ({
  useSnackbar: vi.fn(),
}));

describe("useInstallingExtensionsState", () => {
  const playMock = vi.fn();
  const enqueueSnackbar = vi.fn();
  const closeSnackbar = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockStore.installingProgress = { installed: 0, total: 0, inProgress: false };
    (useSnackbar as Mock).mockReturnValue({
      enqueueSnackbar,
      closeSnackbar,
    });
  });

  const createExtensionData = (count: number): ExtensionData[] => {
    return Array.from({ length: count }, () => ({
      buffer: new Uint8Array([BasicBuilder.number()]),
    }));
  };

  const createSuccessResult = (): InstallExtensionsResult => ({ success: true });

  const createFailureResult = (message: string): InstallExtensionsResult => ({
    success: false,
    error: new Error(message),
  });

  describe("Complete Success Scenarios", () => {
    it("should show success message when all extensions install successfully", async () => {
      // Given
      const extensionsData = createExtensionData(3);
      mockInstallExtensions
        .mockResolvedValueOnce([createSuccessResult()])
        .mockResolvedValueOnce([createSuccessResult()])
        .mockResolvedValueOnce([createSuccessResult()]);

      const { result } = renderHook(() =>
        useInstallingExtensionsState({
          isPlaying: false,
          playerEvents: { play: playMock },
        }),
      );

      // When
      await act(async () => {
        await result.current.installFoxeExtensions(extensionsData);
      });

      // Then
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        "Successfully installed all 3 extensions.",
        expect.objectContaining({ variant: "success" }),
      );
    });
  });

  describe("Failure Scenarios", () => {
    it.each([
      {
        name: "some extensions fail",
        results: [createSuccessResult(), createFailureResult("Bad archive")],
        summary: "Installed 1 of 2 extensions successfully.",
        variant: "warning",
        details: "Details: Bad archive",
      },
      {
        name: "all extensions fail for different reasons",
        results: [createFailureResult("Bad archive"), createFailureResult("Storage is full")],
        summary: "Failed to install all 2 extensions.",
        variant: "error",
        details: "Details: Bad archive, Storage is full",
      },
      {
        name: "all extensions fail for the same reason",
        results: [createFailureResult("Storage is full"), createFailureResult("Storage is full")],
        summary: "Failed to install all 2 extensions.",
        variant: "error",
        details: "Details: Storage is full",
      },
    ])("should show the reasons when $name", async ({ results, summary, variant, details }) => {
      // Given
      for (const installResult of results) {
        mockInstallExtensions.mockResolvedValueOnce([installResult]);
      }
      const { result } = renderHook(() =>
        useInstallingExtensionsState({
          isPlaying: false,
          playerEvents: { play: playMock },
        }),
      );

      // When
      await act(async () => {
        await result.current.installFoxeExtensions(createExtensionData(results.length));
      });

      // Then
      expect(enqueueSnackbar).toHaveBeenCalledWith(summary, expect.objectContaining({ variant }));
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        details,
        expect.objectContaining({ variant: "error", persist: true }),
      );
    });
  });

  describe("Progress and State Management", () => {
    it("should manage installation progress correctly", async () => {
      // Given
      const extensionsData = createExtensionData(2);
      mockInstallExtensions
        .mockResolvedValueOnce([createSuccessResult()])
        .mockResolvedValueOnce([createSuccessResult()]);

      const { result } = renderHook(() =>
        useInstallingExtensionsState({
          isPlaying: true,
          playerEvents: { play: playMock },
        }),
      );

      // When
      await act(async () => {
        await result.current.installFoxeExtensions(extensionsData);
      });

      // Then
      expect(mockSetInstallingProgress.mock.calls).toEqual([
        [{ installed: 0, total: 2, inProgress: true }],
        [{ installed: 1, total: 2, inProgress: true }],
        [{ installed: 2, total: 2, inProgress: true }],
        [{ installed: 0, total: 0, inProgress: false }],
      ]);
      expect(playMock).toHaveBeenCalled();
    });

    it("should show progress snackbar when installation is in progress", () => {
      // Given
      const extensionsToBeInstalled = BasicBuilder.number();
      mockStore.installingProgress = {
        installed: 0,
        total: extensionsToBeInstalled,
        inProgress: true,
      };

      // When
      renderHook(() =>
        useInstallingExtensionsState({
          isPlaying: false,
          playerEvents: { play: playMock },
        }),
      );

      // Then
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        `Installing ${extensionsToBeInstalled} extensions...`,
        expect.objectContaining({
          variant: "info",
          persist: true,
          preventDuplicate: true,
        }),
      );
    });
  });

  describe("Error Handling", () => {
    it("should show error message when installation process throws exception", async () => {
      // Given
      const errorMessage = BasicBuilder.string();
      const error = new Error(errorMessage);
      const extensionsData = createExtensionData(1);
      mockInstallExtensions.mockRejectedValue(error);

      const { result } = renderHook(() =>
        useInstallingExtensionsState({
          isPlaying: false,
          playerEvents: { play: playMock },
        }),
      );

      // When
      await act(async () => {
        await result.current.installFoxeExtensions(extensionsData);
      });

      // Then
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        `An error occurred during extension installation: ${errorMessage}`,
        expect.objectContaining({ variant: "error" }),
      );
      expect(mockSetInstallingProgress).toHaveBeenLastCalledWith({
        installed: 0,
        total: 0,
        inProgress: false,
      });
    });
  });
});
