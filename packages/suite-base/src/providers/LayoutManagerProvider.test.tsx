/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { render, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";

import { useOnline, useVisibilityState } from "@digitalis/hooks";
import { UserProfileStorageContext } from "@digitalis/suite-base/context/UserProfileStorageContext";
import LayoutManagerProvider, {
  CHANGES_CHANNEL_NAME,
  nextSyncDelayMs,
  SYNC_LOCK_NAME,
} from "@digitalis/suite-base/providers/LayoutManagerProvider";
import { ILayoutStorage, Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import { IRemoteLayoutStorage } from "@digitalis/suite-base/services/IRemoteLayoutStorage";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutManager from "@digitalis/suite-base/services/LayoutManager/MockLayoutManager";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

// Mock dependencies
vi.mock("@digitalis/hooks");

const mockLayoutManager = new MockLayoutManager();
const layoutStorage = {} as ILayoutStorage;
const remote = {} as IRemoteLayoutStorage;

vi.mock("@digitalis/suite-base/services/LayoutManager/LayoutManager", () => ({
  default: vi.fn(function () {
    return mockLayoutManager;
  }),
}));

describe("LayoutManagerProvider", () => {
  // Mock necessary hooks to render <LayoutManagerProvider local={layoutStorage} remote={remote} /> component, otherwise it will fail
  (useOnline as Mock).mockReturnValue(true);
  (useVisibilityState as Mock).mockReturnValue("visible");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should call layoutManager.setOnline accordingly with useOnline", async () => {
    (useOnline as Mock).mockReturnValueOnce(false);

    // 1 render with true and another with false.
    render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);
    render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);

    await waitFor(() => {
      expect(mockLayoutManager.setOnline).toHaveBeenCalledTimes(2);
      expect(mockLayoutManager.setOnline).toHaveBeenCalledWith({ online: true });
      expect(mockLayoutManager.setOnline).toHaveBeenCalledWith({ online: false });
    });
  });

  it("should call layoutManager.syncWithRemote", async () => {
    render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);

    await waitFor(() => {
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(1);
    });
  });

  it("should not call layoutManager.syncWithRemote if offline", async () => {
    (useOnline as Mock).mockReturnValueOnce(false);

    render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);

    await waitFor(() => {
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(0);
    });
  });

  it("should not call layoutManager.syncWithRemote if not visible", async () => {
    (useVisibilityState as Mock).mockReturnValueOnce("invisible");

    render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);

    await waitFor(() => {
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(0);
    });
  });

  it("should not call layoutManager.syncWithRemote if there is not remote storage", async () => {
    render(<LayoutManagerProvider local={layoutStorage} />);

    await waitFor(() => {
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(0);
    });
  });

  it("should give the favorites storages to the layout manager and load favorites", () => {
    // Given
    const userProfile = { getUserProfile: vi.fn(), setUserProfile: vi.fn() };
    const remoteFavorites = {
      getFavoriteLayoutIds: vi.fn(),
      addFavoriteLayout: vi.fn(),
      removeFavoriteLayout: vi.fn(),
    };

    // When
    render(
      <UserProfileStorageContext.Provider value={userProfile}>
        <LayoutManagerProvider
          local={layoutStorage}
          remote={remote}
          remoteFavorites={remoteFavorites}
        />
      </UserProfileStorageContext.Provider>,
    );

    // Then
    expect(vi.mocked(LayoutManager)).toHaveBeenCalledWith(
      expect.objectContaining({ userProfile, remoteFavorites }),
    );
    expect(mockLayoutManager.loadFavorites).toHaveBeenCalled();
  });

  it("waits about two minutes between successful syncs and backs off after failures", () => {
    expect(nextSyncDelayMs(0, 0)).toBe(108_000);
    expect(nextSyncDelayMs(0, 1)).toBe(132_000);
    expect(nextSyncDelayMs(1, 0.5)).toBe(30_000);
    expect(nextSyncDelayMs(10, 1)).toBe(120_000);
  });

  it("uploads a saved personal layout after two seconds instead of two minutes", async () => {
    vi.useFakeTimers();
    try {
      const personalRemote = { personalLayouts: "write" } as IRemoteLayoutStorage;
      const { unmount } = render(
        <LayoutManagerProvider local={layoutStorage} remote={personalRemote} />,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(1);

      const emit = (updatedLayout: Layout) => {
        for (const [, listener] of mockLayoutManager.on.mock.calls.filter(
          ([name]) => name === "change",
        )) {
          listener({ type: "change", updatedLayout });
        }
      };
      emit(LayoutBuilder.layout({ permission: "ORG_WRITE" }));
      await vi.advanceTimersByTimeAsync(3000);
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(1);

      emit(
        LayoutBuilder.layout({
          permission: "CREATOR_WRITE",
          syncInfo: { status: "updated", lastRemoteSavedAt: undefined },
        }),
      );
      await vi.advanceTimersByTimeAsync(3000);
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits after a failed sync, also when a layout was saved while it ran", async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      let fail: (error: Error) => void = () => {};
      mockLayoutManager.syncWithRemote.mockImplementationOnce(async () => {
        await new Promise<void>((_resolve, reject) => {
          fail = reject;
        });
      });
      const { unmount } = render(
        <LayoutManagerProvider
          local={layoutStorage}
          remote={{ personalLayouts: "write" } as IRemoteLayoutStorage}
        />,
      );
      await vi.advanceTimersByTimeAsync(0);
      for (const [name, listener] of mockLayoutManager.on.mock.calls) {
        if (name === "change") {
          listener({ type: "delete", layoutId: "a" });
        }
      }
      await vi.advanceTimersByTimeAsync(3000);
      fail(new Error("unreachable"));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(2);
      unmount();
      expect(console.error).toHaveBeenCalledTimes(1);
      vi.mocked(console.error).mockClear();
    } finally {
      random.mockRestore();
      vi.useRealTimers();
    }
  });

  describe("across tabs", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete (navigator as { locks?: unknown }).locks;
      mockLayoutManager.on.mockReset();
      mockLayoutManager.emitChange.mockReset();
    });

    it("syncs only while holding the sync lock", async () => {
      let grant: (() => Promise<void>) | undefined;
      const request = vi.fn(
        async (_name: string, _options: unknown, callback: () => Promise<void>) => {
          grant = callback;
          await new Promise<void>(() => {});
        },
      );
      Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });

      render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);

      expect(request).toHaveBeenCalledWith(SYNC_LOCK_NAME, expect.anything(), expect.any(Function));
      await Promise.resolve();
      expect(mockLayoutManager.syncWithRemote).not.toHaveBeenCalled();

      void grant!();
      await waitFor(() => {
        expect(mockLayoutManager.syncWithRemote).toHaveBeenCalledTimes(1);
      });
    });

    it("posts local changes to other tabs and replays theirs without echoing them", () => {
      const channels: FakeChannel[] = [];
      class FakeChannel {
        public onmessage: ((event: MessageEvent) => void) | undefined;
        public posted: unknown[] = [];
        public constructor(public name: string) {
          channels.push(this);
        }
        public postMessage(message: unknown) {
          this.posted.push(message);
        }
        public close() {}
      }
      vi.stubGlobal("BroadcastChannel", FakeChannel);
      const listeners: ((event: unknown) => void)[] = [];
      mockLayoutManager.on.mockImplementation((name: string, listener: (e: unknown) => void) => {
        if (name === "change") {
          listeners.push(listener);
        }
      });
      // Like the real manager, emitChange calls the listeners synchronously.
      mockLayoutManager.emitChange.mockImplementation((event: unknown) => {
        listeners.forEach((listener) => {
          listener(event);
        });
      });

      render(<LayoutManagerProvider local={layoutStorage} remote={remote} />);
      const channel = channels.find((c) => c.name === CHANGES_CHANNEL_NAME)!;

      const local = { type: "change", updatedLayout: undefined };
      listeners.forEach((listener) => {
        listener(local);
      });
      expect(channel.posted).toEqual([local]);

      const fromOtherTab = { type: "delete", layoutId: "a" };
      channel.onmessage!({ data: fromOtherTab } as MessageEvent);
      expect(mockLayoutManager.emitChange).toHaveBeenCalledWith(fromOtherTab);
      expect(channel.posted).toEqual([local]);
    });
  });
});
