// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import type { Mocked } from "vitest";

import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { ISO8601Timestamp } from "@digitalis/suite-base/services/ILayoutStorage";
import {
  IRemoteLayoutStorage,
  RemoteLayout,
} from "@digitalis/suite-base/services/IRemoteLayoutStorage";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

import { updateOrFetchLayout } from "./updateOrFetchLayouts";

vi.mock("@digitalis/log", () => ({
  default: {
    getLogger: vi.fn(() => ({
      info: vi.fn(),
    })),
  },
}));

describe("updateOrFetchLayout", () => {
  let mockRemoteStorage: Mocked<IRemoteLayoutStorage>;
  let updateParams: Parameters<IRemoteLayoutStorage["updateLayout"]>[0];
  let remoteLayout: RemoteLayout;

  beforeEach(() => {
    mockRemoteStorage = {
      workspace: BasicBuilder.string(),
      getLayouts: vi.fn(),
      getLayout: vi.fn(),
      saveNewLayout: vi.fn(),
      updateLayout: vi.fn(),
      deleteLayout: vi.fn(),
    };

    updateParams = {
      id: BasicBuilder.string() as LayoutID,
      externalId: BasicBuilder.string(),
      name: BasicBuilder.string(),
      savedAt: new Date().toISOString() as ISO8601Timestamp,
    };

    remoteLayout = LayoutBuilder.remoteLayout({
      id: updateParams.id,
      name: updateParams.name,
    });
  });

  describe("when updateLayout succeeds", () => {
    it("should return the new layout from the successful update", async () => {
      // Given
      const successResponse = {
        status: "success" as const,
        newLayout: remoteLayout,
      };
      mockRemoteStorage.updateLayout.mockResolvedValue(successResponse);

      // When
      const result = await updateOrFetchLayout(mockRemoteStorage, updateParams);

      // Then
      expect(result).toEqual({ layout: remoteLayout, isConflict: false });
      expect(mockRemoteStorage.updateLayout).toHaveBeenCalledWith(updateParams);
      expect(mockRemoteStorage.getLayout).not.toHaveBeenCalled();
    });
  });

  describe("when updateLayout returns conflict", () => {
    beforeEach(() => {
      const conflictResponse = { status: "conflict" as const };
      mockRemoteStorage.updateLayout.mockResolvedValue(conflictResponse);
    });

    it("should fetch and return the server version when conflict occurs", async () => {
      // Given
      mockRemoteStorage.getLayout.mockResolvedValue(remoteLayout);

      // When
      const result = await updateOrFetchLayout(mockRemoteStorage, updateParams);

      // Then
      expect(result).toEqual({ layout: remoteLayout, isConflict: true });
      expect(mockRemoteStorage.updateLayout).toHaveBeenCalledWith(updateParams);
      expect(mockRemoteStorage.getLayout).toHaveBeenCalledWith(updateParams.id);
    });

    it("should throw error when conflict occurs but layout is not found on server", async () => {
      // Given
      mockRemoteStorage.getLayout.mockResolvedValue(undefined);

      // When & Then
      await expect(updateOrFetchLayout(mockRemoteStorage, updateParams)).rejects.toThrow(
        `Update rejected but layout is not present on server: ${updateParams.id}`,
      );
      expect(mockRemoteStorage.updateLayout).toHaveBeenCalledWith(updateParams);
      expect(mockRemoteStorage.getLayout).toHaveBeenCalledWith(updateParams.id);
    });
  });
});
