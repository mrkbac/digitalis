/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import type { Mock } from "vitest";

import { Condvar } from "@digitalis/den/async";
import {
  CurrentLayoutLocalStorageSyncAdapter,
  flushPendingLayoutSave,
} from "@digitalis/suite-base/components/CurrentLayoutLocalStorageSyncAdapter";
import { PanelRemounter } from "@digitalis/suite-base/components/PanelRemounter";
import {
  CurrentLayoutActions,
  LayoutData,
  LayoutID,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import { SharedRootContext } from "@digitalis/suite-base/context/SharedRootContext";
import {
  UserProfileStorage,
  UserProfileStorageContext,
} from "@digitalis/suite-base/context/UserProfileStorageContext";
import CurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider";
import {
  BUSY_POLLING_INTERVAL_MS,
  BUSY_POLLING_TIMEOUT_MS,
  FAVORITES_TIMEOUT_MS,
  MAX_SUPPORTED_LAYOUT_VERSION,
} from "@digitalis/suite-base/providers/CurrentLayoutProvider/constants";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { ILayoutManager, LayoutFavorites } from "@digitalis/suite-base/services/ILayoutManager";
import { ISO8601Timestamp, Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutStorage from "@digitalis/suite-base/services/MockLayoutStorage";
import {
  deleteLayoutHistory,
  loadLayoutHistory,
  saveLayoutHistory,
} from "@digitalis/suite-base/services/layoutHistoryStorage";
import { migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { showToast } from "@digitalis/suite-base/ui/toast";

// Each test starts without a saved layout history.
vi.mock("@digitalis/suite-base/services/layoutHistoryStorage", () => ({
  loadLayoutHistory: vi.fn(async () => undefined),
  saveLayoutHistory: vi.fn(),
  deleteLayoutHistory: vi.fn(async () => {}),
}));

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));

const TEST_LAYOUT: LayoutData = {
  layout: { panels: ["ExamplePanel!1"] },
  configById: {},
  globalVariables: {},
  userNodes: {},
  playbackConfig: {
    speed: 0.2,
  },
};

function mockThrow(name: string) {
  return () => {
    throw new Error(`Unexpected mock function call ${name}`);
  };
}

function makeMockLayoutManager() {
  const favorites: LayoutFavorites = { personal: new Set(), shared: new Set() };
  return {
    supportsSharing: false,
    supportsSyncing: false,
    isBusy: vi.fn().mockReturnValue(false),
    isOnline: false,
    error: undefined,
    favorites,
    on: vi.fn(),
    off: vi.fn(),
    setError: vi.fn(),
    setOnline: vi.fn(),
    getLayouts: vi.fn(),
    getLayout: vi.fn(),
    saveNewLayout: vi.fn().mockImplementation(mockThrow("saveNewLayout")),
    updateLayout: vi.fn().mockImplementation(mockThrow("updateLayout")),
    deleteLayout: vi.fn().mockImplementation(mockThrow("deleteLayout")),
    overwriteLayout: vi.fn().mockImplementation(mockThrow("overwriteLayout")),
    revertLayout: vi.fn().mockImplementation(mockThrow("revertLayout")),
    restoreVersion: vi.fn().mockImplementation(mockThrow("revertLayout")),
    makePersonalCopy: vi.fn().mockImplementation(mockThrow("makePersonalCopy")),
    syncWithRemote: vi.fn().mockResolvedValue(undefined),
    loadFavorites: vi.fn().mockResolvedValue(favorites),
    canFavorite: vi.fn().mockReturnValue(false),
    setFavorite: vi.fn().mockImplementation(mockThrow("setFavorite")),
  };
}
function makeMockUserProfile() {
  return {
    getUserProfile: vi.fn().mockImplementation(mockThrow("getUserProfile")),
    setUserProfile: vi.fn().mockImplementation(mockThrow("setUserProfile")),
  };
}

function renderTest({
  mockLayoutManager,
  mockUserProfile,
  mockAppParameters = {},
  siblings,
}: {
  mockLayoutManager: ILayoutManager;
  mockUserProfile: UserProfileStorage;
  mockAppParameters?: Record<string, string>;
  /** Rendered next to the hook, inside the provider */
  siblings?: React.ReactNode;
}) {
  const childMounted = new Condvar();
  const childMountedWait = childMounted.wait();
  const all: Array<{
    actions: CurrentLayoutActions;
    layoutState: LayoutState;
    childMounted: Promise<void>;
  }> = [];
  const { result } = renderHook(
    () => {
      const value = {
        actions: useCurrentLayoutActions(),
        layoutState: useCurrentLayoutSelector((state) => state),
        childMounted: childMountedWait,
      };
      all.push(value);
      return value;
    },
    {
      wrapper: function Wrapper({ children }) {
        useEffect(() => {
          childMounted.notifyAll();
        }, []);
        return (
          <SharedRootContext.Provider
            value={{
              deepLinks: [],
              dataSources: [],
              extensionLoaders: [],
              appParameters: mockAppParameters,
            }}
          >
            <LayoutManagerContext.Provider value={mockLayoutManager}>
              <UserProfileStorageContext.Provider value={mockUserProfile}>
                <CurrentLayoutProvider>
                  {children}
                  {siblings}
                </CurrentLayoutProvider>
              </UserProfileStorageContext.Provider>
            </LayoutManagerContext.Provider>
          </SharedRootContext.Provider>
        );
      },
    },
  );
  return { result, all };
}

describe("CurrentLayoutProvider", () => {
  const mockLayoutManager = makeMockLayoutManager();
  const mockUserProfile = makeMockUserProfile();

  beforeEach(() => {
    // Default mocks
    mockLayoutManager.getLayout.mockImplementation(async () => undefined);
    mockLayoutManager.getLayouts.mockImplementation(() => []);
    mockLayoutManager.loadFavorites.mockResolvedValue({ personal: new Set(), shared: new Set() });
    mockLayoutManager.favorites = { personal: new Set(), shared: new Set() };
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: undefined });
  });

  afterEach(() => {
    (console.warn as Mock).mockClear();
    vi.clearAllMocks();
  });

  it("uses currentLayoutId from UserProfile to load from LayoutStorage", async () => {
    const expectedState: LayoutData = {
      layout: { panels: ["Foo!bar"] },
      configById: { "Foo!bar": { setting: 1 } },
      globalVariables: { var: "hello" },
      userNodes: { node1: { name: "node", sourceCode: "node()" } },
      playbackConfig: { speed: 0.1 },
      version: 5,
    };
    const condvar = new Condvar();
    const layoutStorageGetCalledWait = condvar.wait();

    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "example",
          name: "Example layout",
          data: { data: expectedState },
          permission: "CREATOR_WRITE",
        },
      ];
    });

    mockLayoutManager.getLayout.mockImplementation(async () => {
      condvar.notifyAll();
      return {
        id: "example",
        name: "Example layout",
        baseline: { updatedAt: new Date(10).toISOString(), data: expectedState },
      };
    });

    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });

    const { all } = renderTest({ mockLayoutManager, mockUserProfile });
    await act(async () => {
      await layoutStorageGetCalledWait;
    });

    expect(mockLayoutManager.getLayouts).toHaveBeenCalled();
    await waitFor(() => {
      const last = all.at(-1);
      expect(last instanceof Error ? undefined : last?.layoutState).toEqual({
        selectedLayout: {
          loading: false,
          id: "example",
          data: expectedState,
          name: "Example layout",
          isAutomatic: false,
          externalEdit: true,
        },
      });
    });
  });

  it("refuses to load an incompatible layout", async () => {
    const expectedState: LayoutData = {
      layout: { panels: ["Foo!bar"] },
      configById: { "Foo!bar": { setting: 1 } },
      globalVariables: { var: "hello" },
      userNodes: { node1: { name: "node", sourceCode: "node()" } },
      playbackConfig: { speed: 0.1 },
      version: MAX_SUPPORTED_LAYOUT_VERSION + 1,
    };

    const condvar = new Condvar();
    const layoutStorageGetCalledWait = condvar.wait();

    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "example",
          name: "Example layout",
          data: { data: expectedState },
          permission: "CREATOR_WRITE",
        },
      ];
    });

    mockLayoutManager.getLayout.mockImplementation(async () => {
      condvar.notifyAll();
      return {
        id: "example",
        name: "Example layout",
        baseline: { updatedAt: new Date(10).toISOString(), data: expectedState },
      };
    });

    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });

    const { all } = renderTest({ mockLayoutManager, mockUserProfile });
    await act(async () => {
      await layoutStorageGetCalledWait;
    });

    expect(mockLayoutManager.getLayouts).toHaveBeenCalled();
    expect(all.map((item) => (item instanceof Error ? undefined : item.layoutState))).toEqual([
      { selectedLayout: undefined },
      { selectedLayout: undefined },
    ]);
  });

  it("keeps identity of action functions when modifying layout", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "example",
          name: "Test layout",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
      ];
    });

    mockLayoutManager.updateLayout.mockImplementation(async () => {
      return {
        id: "example",
        name: "Test layout",
        baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
      };
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
    });
    await act(async () => {
      await result.current.childMounted;
    });
    const actions = result.current.actions;
    expect(result.current.actions).toBe(actions);
    act(() => {
      result.current.actions.savePanelConfigs({
        configs: [{ id: "ExamplePanel!1", config: { foo: "bar" } }],
      });
    });

    expect(result.current.actions.savePanelConfigs).toBe(actions.savePanelConfigs);
  });

  it("undoes and redoes layout edits", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockLayoutManager.updateLayout.mockImplementation(async () => ({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    }));
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });

    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await act(async () => {
      await result.current.childMounted;
    });
    const config = () => result.current.layoutState.selectedLayout?.data?.configById;
    await waitFor(() => {
      expect(config()).toEqual({});
    });

    const save = (foo: string) => {
      act(() => {
        result.current.actions.savePanelConfigs({
          configs: [{ id: "ExamplePanel!1", config: { foo } }],
        });
      });
    };
    // The panel's first config is its initial state, not an undo step.
    save("initial");
    save("changed");
    expect(config()).toEqual({ "ExamplePanel!1": { foo: "changed" } });
    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(config()).toEqual({ "ExamplePanel!1": { foo: "initial" } });
    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(config()).toEqual({ "ExamplePanel!1": { foo: "initial" } });
    act(() => {
      result.current.actions.redoLayoutChange();
    });
    expect(config()).toEqual({ "ExamplePanel!1": { foo: "changed" } });
  });

  it("undoes to a step saved under former setting names", async () => {
    const layoutData = (config: PanelConfig): LayoutData => ({
      ...TEST_LAYOUT,
      layout: { panels: ["Gauge!1"] },
      configById: { "Gauge!1": config },
    });
    const layout = {
      id: "example",
      name: "Test layout",
      baseline: { data: layoutData({ displayMode: "slider" }), updatedAt: "2026-01-01T00:00:00Z" },
    };
    mockLayoutManager.getLayouts.mockResolvedValue([layout]);
    mockLayoutManager.getLayout.mockResolvedValue(layout);
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    vi.mocked(loadLayoutHistory).mockResolvedValueOnce({
      entries: [
        { data: layoutData({ displayMode: "roll" }), savedAt: 1, kind: "opened" },
        { data: layoutData({ displayMode: "slider" }), savedAt: 2, kind: "opened" },
      ],
      index: 1,
    });

    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await act(async () => {
      await result.current.childMounted;
    });
    const config = () => result.current.layoutState.selectedLayout?.data?.configById;
    await waitFor(() => {
      expect(config()).toEqual({ "Gauge!1": { style: "bar" } });
    });
    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(config()).toEqual({ "Gauge!1": { style: "roll" } });
  });

  it("takes a rename of the open layout without losing its undo history", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockLayoutManager.updateLayout.mockImplementation(async () => ({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    }));
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await act(async () => {
      await result.current.childMounted;
    });
    const config = () => result.current.layoutState.selectedLayout?.data?.configById;
    await waitFor(() => {
      expect(config()).toEqual({});
    });
    for (const foo of ["initial", "changed"]) {
      act(() => {
        result.current.actions.savePanelConfigs({
          configs: [{ id: "ExamplePanel!1", config: { foo } }],
        });
      });
    }
    const data = result.current.layoutState.selectedLayout?.data;

    // The layout menu's rename: only the name is stored, and the change event carries it.
    act(() => {
      mockLayoutManager.on.mock.calls
        .filter(([name]) => name === "change")
        .forEach(([, listener]) => {
          (listener as (event: unknown) => void)({
            type: "change",
            updatedLayout: { id: "example", name: "Renamed", baseline: { data: TEST_LAYOUT } },
          });
        });
    });
    expect(result.current.layoutState.selectedLayout?.name).toBe("Renamed");
    expect(result.current.layoutState.selectedLayout?.data).toBe(data);
    expect(mockLayoutManager.getLayout).toHaveBeenCalledTimes(1);
    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(config()).toEqual({ "ExamplePanel!1": { foo: "initial" } });
  });

  it("remounts a panel whose config undo or redo replaces, but not on its own saves", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockLayoutManager.updateLayout.mockImplementation(async () => ({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    }));
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    let mounts = 0;
    // Like a panel that reads its config only on mount (3D, extension panels, Raw Messages).
    function ReadsConfigOnMount() {
      useEffect(() => {
        mounts++;
      }, []);
      return <></>;
    }

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
      siblings: (
        <PanelStateContextProvider>
          <PanelRemounter id="ExamplePanel!1">
            <ReadsConfigOnMount />
          </PanelRemounter>
        </PanelStateContextProvider>
      ),
    });
    await act(async () => {
      await result.current.childMounted;
    });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.loading).toBe(false);
    });
    const save = (foo: string) => {
      act(() => {
        result.current.actions.savePanelConfigs({
          configs: [{ id: "ExamplePanel!1", config: { foo } }],
        });
      });
    };
    save("initial");
    save("changed");
    expect(mounts).toBe(1);

    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(mounts).toBe(2);
    act(() => {
      result.current.actions.redoLayoutChange();
    });
    expect(mounts).toBe(3);
    save("again");
    expect(mounts).toBe(3);
  });

  it("doesn't remount a panel that undo removes from the layout", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockLayoutManager.updateLayout.mockImplementation(async () => ({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    }));
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    let mounts = 0;
    function ReadsConfigOnMount() {
      useEffect(() => {
        mounts++;
      }, []);
      return <></>;
    }

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
      siblings: (
        <PanelStateContextProvider>
          <PanelRemounter id="ExamplePanel!2">
            <ReadsConfigOnMount />
          </PanelRemounter>
        </PanelStateContextProvider>
      ),
    });
    await act(async () => {
      await result.current.childMounted;
    });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.loading).toBe(false);
    });
    act(() => {
      result.current.actions.addPanel({ id: "ExamplePanel!2", config: { foo: "added" } });
    });
    act(() => {
      result.current.actions.undoLayoutChange();
    });

    expect(result.current.layoutState.selectedLayout?.data?.configById["ExamplePanel!2"]).toBe(
      undefined,
    );
    expect(mounts).toBe(1);
  });

  it("continues the selected layout's saved history", async () => {
    // Saved as the provider shows it: migrated.
    const current = migratePanelsState(TEST_LAYOUT);
    const earlier = { ...current, globalVariables: { step: 1 } };
    vi.mocked(loadLayoutHistory).mockResolvedValueOnce({
      entries: [
        { data: earlier, savedAt: 1 },
        { data: current, savedAt: 2 },
      ],
      index: 1,
    });
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.data).toBeDefined();
    });
    expect(loadLayoutHistory).toHaveBeenCalledWith("example");

    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(result.current.layoutState.selectedLayout?.data?.globalVariables).toEqual({ step: 1 });
  });

  it("keeps a rename that happens while the layout's history is loading", async () => {
    let finishLoad: (value: undefined) => void = () => {};
    vi.mocked(loadLayoutHistory).mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoad = resolve;
      }),
    );
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(loadLayoutHistory).toHaveBeenCalledWith("example");
    });

    act(() => {
      mockLayoutManager.on.mock.calls
        .filter(([name]) => name === "change")
        .forEach(([, listener]) => {
          (listener as (event: unknown) => void)({
            type: "change",
            updatedLayout: { id: "example", name: "Renamed", baseline: { data: TEST_LAYOUT } },
          });
        });
    });
    await act(async () => {
      finishLoad(undefined);
    });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.loading).toBe(false);
    });
    expect(result.current.layoutState.selectedLayout?.name).toBe("Renamed");
  });

  it("keeps a revert that happens while the layout's history is loading", async () => {
    let finishLoad: (value: undefined) => void = () => {};
    vi.mocked(loadLayoutHistory).mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoad = resolve;
      }),
    );
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    const { result, all } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(loadLayoutHistory).toHaveBeenCalledWith("example");
    });

    const reverted = { ...TEST_LAYOUT, globalVariables: { reverted: true } };
    act(() => {
      mockLayoutManager.on.mock.calls
        .filter(([name]) => name === "change")
        .forEach(([, listener]) => {
          (listener as (event: unknown) => void)({
            type: "revert",
            updatedLayout: { id: "example", name: "Test layout", baseline: { data: reverted } },
          });
        });
    });
    // Not editable before the layout's own history is ready.
    expect(result.current.layoutState.selectedLayout?.loading).toBe(true);

    await act(async () => {
      finishLoad(undefined);
    });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.data?.globalVariables).toEqual({
        reverted: true,
      });
    });
    expect(
      all.some(
        (item) =>
          !(item instanceof Error) &&
          item.layoutState.selectedLayout?.loading === false &&
          item.layoutState.selectedLayout.data?.globalVariables.reverted !== true,
      ),
    ).toBe(false);

    // The revert is undoable back to the layout as it was loaded.
    act(() => {
      result.current.actions.undoLayoutChange();
    });
    expect(result.current.layoutState.selectedLayout?.data?.globalVariables).toEqual(
      TEST_LAYOUT.globalVariables,
    );
  });

  it("saves the history under the selected layout and stops when that layout is deleted", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      {
        id: "example",
        name: "Test layout",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
    ]);
    mockLayoutManager.getLayout.mockResolvedValue({
      id: "example",
      name: "Test layout",
      baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "example" });
    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout?.data).toBeDefined();
    });
    expect(saveLayoutHistory).toHaveBeenLastCalledWith("example", expect.anything());

    const changeListeners = mockLayoutManager.on.mock.calls
      .filter(([name]) => name === "change")
      .map(([, listener]) => listener as (event: unknown) => void);
    act(() => {
      changeListeners.forEach((listener) => {
        listener({ type: "delete", layoutId: "example" });
      });
    });
    expect(deleteLayoutHistory).toHaveBeenCalledWith("example");

    vi.mocked(saveLayoutHistory).mockClear();
    act(() => {
      result.current.actions.setGlobalVariables({ v: 1 });
    });
    expect(saveLayoutHistory).not.toHaveBeenCalled();
  });

  it("selects the first layout in alphabetic order, when there is no selected layout", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "layout1",
          name: "LAYOUT 1",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout2",
          name: "ABC Layout 2",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
      ];
    });

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    await waitFor(() => {
      expect(mockLayoutManager.getLayout).toHaveBeenCalledWith("layout2");
    });
  });

  it("keeps a layout selected while the startup selection is still running", async () => {
    // e.g. a `layoutUrl` link installs and selects its layout before favorites finish loading.
    const favoritesLoaded = new Condvar();
    const favoritesWait = favoritesLoaded.wait();
    mockLayoutManager.loadFavorites.mockImplementation(async () => {
      await favoritesWait;
      return { personal: new Set(), shared: new Set() };
    });
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      { id: "startup", name: "A startup layout", permission: "CREATOR_WRITE" },
      { id: "linked", name: "Z linked layout", permission: "CREATOR_WRITE" },
    ]);
    mockLayoutManager.getLayout.mockImplementation(async (id: string) => ({
      id,
      name: id,
      baseline: { updatedAt: new Date(10).toISOString(), data: TEST_LAYOUT },
    }));
    mockUserProfile.setUserProfile.mockResolvedValue(undefined);

    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(mockLayoutManager.loadFavorites).toHaveBeenCalled();
    });
    act(() => {
      result.current.actions.setSelectedLayoutId("linked" as LayoutID);
    });
    await act(async () => {
      favoritesLoaded.notifyAll();
      await favoritesWait;
    });

    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout).toMatchObject({
        id: "linked",
        loading: false,
      });
    });
    expect(mockLayoutManager.getLayout).not.toHaveBeenCalledWith("startup");
  });

  it("ignores an earlier selection that finishes after a later one", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => [
      { id: "slow", name: "Slow", permission: "CREATOR_WRITE" },
    ]);
    const slowLoaded = new Condvar();
    const slowWait = slowLoaded.wait();
    mockLayoutManager.getLayout.mockImplementation(async (id: string) => {
      if (id === "slow") {
        await slowWait;
      }
      return {
        id,
        name: id,
        baseline: { updatedAt: new Date(10).toISOString(), data: TEST_LAYOUT },
      };
    });
    mockUserProfile.setUserProfile.mockResolvedValue(undefined);

    const { result } = renderTest({ mockLayoutManager, mockUserProfile });
    await waitFor(() => {
      expect(mockLayoutManager.getLayout).toHaveBeenCalledWith("slow");
    });
    act(() => {
      result.current.actions.setSelectedLayoutId("fast" as LayoutID);
    });
    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout).toMatchObject({
        id: "fast",
        loading: false,
      });
    });
    await act(async () => {
      slowLoaded.notifyAll();
      await slowWait;
    });

    expect(result.current.layoutState.selectedLayout?.id).toBe("fast");
  });

  it("selects the first org layout, when current layout is not found", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "layout1",
          name: "LAYOUT 1",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout2",
          name: "ORG Layout 2",
          data: { data: TEST_LAYOUT },
          permission: "ORG_READ",
        },
      ];
    });
    mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "nonexistent" });

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    await waitFor(() => {
      expect(mockLayoutManager.getLayout).toHaveBeenCalledWith("layout2");
    });
  });

  it("selects the first org layout, if any, in alphabetic order, when there is no selected layout", async () => {
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "layout1",
          name: "ABC Layout 1",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout2",
          name: "DEF Layout 2",
          data: { data: TEST_LAYOUT },
          permission: "ORG_READ",
        },
        {
          id: "layout3",
          name: "ABC Layout 3",
          data: { data: TEST_LAYOUT },
          permission: "ORG_READ",
        },
      ];
    });

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    await waitFor(() => {
      expect(mockLayoutManager.getLayout).toHaveBeenCalledWith("layout3");
    });
  });

  it("select a layout through app parameters", async () => {
    const mockAppParameters = { defaultLayout: "LAYOUT 2" };
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "layout1",
          name: "LAYOUT 1",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout2",
          name: "LAYOUT 2",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout3",
          name: "ABC Layout 3",
          data: { data: TEST_LAYOUT },
          permission: "ORG_READ",
        },
      ];
    });

    mockLayoutManager.getLayout.mockImplementation(async (id) => ({
      id,
      name: "Selected",
      baseline: { data: TEST_LAYOUT, savedAt: undefined },
    }));

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
      mockAppParameters,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout).toMatchObject({
        id: "layout2",
        loading: false,
      });
    });
    // A ?layout= override is session-only and must not be persisted to the user profile.
    expect(mockUserProfile.setUserProfile).not.toHaveBeenCalled();
  });

  it("prefers the organizational layout when the app parameter name matches multiple layouts", async () => {
    const mockAppParameters = { defaultLayout: "SHARED LAYOUT" };
    mockLayoutManager.getLayouts.mockImplementation(async () => {
      return [
        {
          id: "personal",
          name: "SHARED LAYOUT",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "org",
          name: "SHARED LAYOUT",
          data: { data: TEST_LAYOUT },
          permission: "ORG_READ",
        },
      ];
    });

    mockLayoutManager.getLayout.mockImplementation(async (id) => ({
      id,
      name: "Selected",
      baseline: { data: TEST_LAYOUT, savedAt: undefined },
    }));

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
      mockAppParameters,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    await waitFor(() => {
      expect(result.current.layoutState.selectedLayout).toMatchObject({
        id: "org",
        loading: false,
      });
    });
  });

  it("should show a message to the user if the defaultLayout from app parameter is not found", async () => {
    const mockAppParameters = { defaultLayout: BasicBuilder.string() };

    const { result } = renderTest({
      mockLayoutManager,
      mockUserProfile,
      mockAppParameters,
    });

    await act(async () => {
      await result.current.childMounted;
    });

    expect(showToast).toHaveBeenCalledWith(
      `The layout '${mockAppParameters.defaultLayout}' specified in the app parameters does not exist.`,
      { variant: "warning" },
    );
  });

  describe("Favorite layouts", () => {
    const layouts = [
      {
        id: "personal-a",
        name: "A personal",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
      {
        id: "personal-b",
        name: "B personal",
        data: { data: TEST_LAYOUT },
        permission: "CREATOR_WRITE",
      },
      {
        id: "shared-c",
        externalId: "remote-c",
        name: "C shared",
        data: { data: TEST_LAYOUT },
        permission: "ORG_WRITE",
      },
      {
        id: "shared-d",
        externalId: "remote-d",
        name: "D shared",
        data: { data: TEST_LAYOUT },
        permission: "ORG_READ",
      },
    ];

    function mockFavorites({
      personal = [],
      shared = [],
    }: {
      personal?: string[];
      shared?: string[];
    }) {
      mockLayoutManager.loadFavorites.mockResolvedValue({
        personal: new Set(personal),
        shared: new Set(shared),
      });
    }

    async function renderAndGetSelectedLayoutId() {
      mockLayoutManager.getLayouts.mockResolvedValue(layouts);
      mockLayoutManager.getLayout.mockImplementation(async (id: string) => {
        const layout = layouts.find((item) => item.id === id);
        return layout && { ...layout, baseline: { data: TEST_LAYOUT } };
      });
      const { result, all } = renderTest({ mockLayoutManager, mockUserProfile });
      await act(async () => {
        await result.current.childMounted;
      });
      return all.find((item) => item.layoutState.selectedLayout?.id)?.layoutState.selectedLayout
        ?.id;
    }

    it("selects the favorite personal layout instead of the last selected layout", async () => {
      // Given a last selected layout and a favorite personal layout
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "shared-c" });
      mockFavorites({ personal: ["personal-b"] });

      // When the app opens
      const selectedLayoutId = await renderAndGetSelectedLayoutId();

      // Then the favorite layout is selected, without replacing the last selected layout
      expect(selectedLayoutId).toBe("personal-b");
      expect(mockUserProfile.setUserProfile).not.toHaveBeenCalled();
    });

    it("keeps the last selected layout over a favorite on a reload", async () => {
      // Given a last selected layout, a favorite layout and a reloaded page
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "shared-c" });
      mockFavorites({ personal: ["personal-b"] });
      const getEntries = vi
        .spyOn(performance, "getEntriesByType")
        .mockReturnValue([{ type: "reload" } as PerformanceNavigationTiming]);

      // When the app opens
      const selectedLayoutId = await renderAndGetSelectedLayoutId();
      getEntries.mockRestore();

      // Then the layout shown before the reload is selected again
      expect(selectedLayoutId).toBe("shared-c");
    });

    it("selects the favorite shared layout", async () => {
      // Given a favorite shared layout
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "personal-a" });
      mockFavorites({ shared: ["remote-d"] });

      // When the app opens
      const selectedLayoutId = await renderAndGetSelectedLayoutId();

      // Then the favorite shared layout is selected
      expect(selectedLayoutId).toBe("shared-d");
    });

    it("prefers the favorite shared layout over the favorite personal layout", async () => {
      // Given a favorite personal layout and a favorite shared layout
      mockFavorites({ personal: ["personal-a"], shared: ["remote-d"] });

      // When the app opens
      const selectedLayoutId = await renderAndGetSelectedLayoutId();

      // Then the favorite shared layout is selected
      expect(selectedLayoutId).toBe("shared-d");
    });

    it("selects the first favorite in alphabetic order when several exist", async () => {
      // Given several favorite shared layouts
      mockFavorites({ shared: ["remote-d", "remote-c"] });

      // When the app opens
      const selectedLayoutId = await renderAndGetSelectedLayoutId();

      // Then the first one in the layout list is selected
      expect(selectedLayoutId).toBe("shared-c");
    });

    it("keeps the layout from app parameters over favorites", async () => {
      // Given a favorite layout and a layout requested through app parameters
      mockFavorites({ personal: ["personal-b"] });
      mockLayoutManager.getLayouts.mockResolvedValue(layouts);
      mockLayoutManager.getLayout.mockImplementation(async (id: string) => {
        const layout = layouts.find((item) => item.id === id);
        return layout && { ...layout, baseline: { data: TEST_LAYOUT } };
      });

      // When the app opens
      const { result, all } = renderTest({
        mockLayoutManager,
        mockUserProfile,
        mockAppParameters: { defaultLayout: "A personal" },
      });
      await act(async () => {
        await result.current.childMounted;
      });

      // Then the requested layout is selected
      expect(
        all.find((item) => item.layoutState.selectedLayout?.id)?.layoutState.selectedLayout?.id,
      ).toBe("personal-a");
    });
  });

  describe("Default layout logic", () => {
    function mockBusyTimes(times: number) {
      Array.from({ length: times }).forEach(() => {
        mockLayoutManager.isBusy.mockReturnValueOnce(true);
      });
      mockLayoutManager.isBusy.mockReturnValue(false);
    }

    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
      vi.useRealTimers();
      (console.warn as Mock).mockRestore();
    });

    it("should resolve immediately if layoutManager is not busy", async () => {
      // Given/When
      mockLayoutManager.isBusy.mockReturnValue(false);

      const { result } = renderTest({ mockLayoutManager, mockUserProfile });

      await act(async () => {
        await result.current.childMounted;
      });

      // Then
      expect(mockLayoutManager.isBusy).toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
      expect(mockLayoutManager.getLayouts).toHaveBeenCalled();
    });

    it("should poll until layoutManager is not busy", async () => {
      // Given/When
      const busyCount = 3;
      mockBusyTimes(busyCount);

      const { result } = renderTest({
        mockLayoutManager,
        mockUserProfile,
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(busyCount * BUSY_POLLING_INTERVAL_MS);
        await result.current.childMounted;
      });

      // Then
      expect(mockLayoutManager.isBusy).toHaveBeenCalledTimes(4);
      expect(console.warn).not.toHaveBeenCalled();
      expect(mockLayoutManager.getLayouts).toHaveBeenCalled();
    });

    it("should not wait more than the favorites timeout and use the favorites loaded so far", async () => {
      // Given favorites that never finish loading, and a personal favorite already loaded
      mockLayoutManager.loadFavorites.mockReturnValue(new Promise(() => {}));
      mockLayoutManager.favorites = { personal: new Set(["layout2"]), shared: new Set() };
      mockLayoutManager.getLayouts.mockResolvedValue([
        {
          id: "layout1",
          name: "Layout 1",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
        {
          id: "layout2",
          name: "Layout 2",
          data: { data: TEST_LAYOUT },
          permission: "CREATOR_WRITE",
        },
      ]);
      mockLayoutManager.getLayout.mockImplementation(async (id: string) => ({
        id,
        name: id,
        baseline: { data: TEST_LAYOUT },
      }));

      // When the favorites timeout elapses
      const { all } = renderTest({ mockLayoutManager, mockUserProfile });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FAVORITES_TIMEOUT_MS + 100);
      });

      // Then the loaded favorite is selected and the delay is logged
      expect(
        all.find((item) => item.layoutState.selectedLayout?.id)?.layoutState.selectedLayout?.id,
      ).toBe("layout2");
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining(`Favorite layouts took longer than ${FAVORITES_TIMEOUT_MS}ms`),
      );
    });

    it("should timeout after 5 seconds, log warning and continue as normal", async () => {
      mockLayoutManager.isBusy.mockReturnValue(true); // Always busy

      const { result } = renderTest({
        mockLayoutManager,
        mockUserProfile,
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(BUSY_POLLING_TIMEOUT_MS + 100);
        await result.current.childMounted;
      });

      expect(console.warn).toHaveBeenCalledWith(
        `CurrentLayoutProvider: timeout after ${BUSY_POLLING_TIMEOUT_MS}ms, continuing anyway`,
      );
      expect(mockLayoutManager.getLayouts).toHaveBeenCalled();
    });
  });

  describe("stored layout while the first sync runs", () => {
    const stored = (panel: string, savedAt: string): Layout => ({
      ...LayoutBuilder.layout({ permission: "CREATOR_WRITE" }),
      id: "stored" as LayoutID,
      working: undefined,
      baseline: {
        data: { ...TEST_LAYOUT, layout: { panels: [panel] } },
        savedAt: savedAt as ISO8601Timestamp,
      },
    });
    const start = async () => {
      const layout = stored("Plot!old", "2026-01-01T00:00:00.000Z");
      const manager = { ...makeMockLayoutManager(), isBusy: vi.fn(() => true) };
      manager.getLayouts.mockResolvedValue([layout]);
      manager.getLayout.mockResolvedValue(layout);
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: layout.id });
      const { result } = renderTest({ mockLayoutManager: manager, mockUserProfile });
      await waitFor(() => {
        expect(result.current.layoutState.selectedLayout?.loading).toBe(false);
      });
      const finishSync = async (synced: Layout) => {
        manager.getLayout.mockResolvedValue(synced);
        await act(async () => {
          for (const [, listener] of manager.on.mock.calls) {
            await listener({ type: "change", updatedLayout: undefined });
          }
        });
      };
      const shown = () => result.current.layoutState.selectedLayout?.data?.layout;
      return { finishSync, shown };
    };

    it("is shown without waiting, and replaced when the server has a newer version", async () => {
      const { finishSync, shown } = await start();
      expect(shown()).toEqual({ panels: ["Plot!old"] });

      await finishSync(stored("Plot!new", "2026-01-02T00:00:00.000Z"));
      expect(shown()).toEqual({ panels: ["Plot!new"] });

      // Someone works with it now
      await finishSync(stored("Plot!newer", "2026-01-03T00:00:00.000Z"));
      expect(shown()).toEqual({ panels: ["Plot!new"] });
    });
  });

  describe("Fallback Default layout creation", () => {
    it("creates a personal Default layout when no layouts exist", async () => {
      // Given a layout manager with no existing layouts and a user profile without a selection
      const localOnlyManager = makeMockLayoutManager();
      localOnlyManager.getLayouts.mockResolvedValue([]);
      localOnlyManager.saveNewLayout.mockResolvedValue({
        id: "new-default",
        name: "Default",
        baseline: { data: TEST_LAYOUT, updatedAt: new Date(10).toISOString() },
      });
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: undefined });

      // When the provider initializes
      const { result } = renderTest({ mockLayoutManager: localOnlyManager, mockUserProfile });
      await act(async () => {
        await result.current.childMounted;
      });

      // Then a personal Default layout is created
      expect(localOnlyManager.saveNewLayout).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Default", permission: "CREATOR_WRITE" }),
      );
    });

    it("opens the account's layout instead on the account's first start on this device", async () => {
      const synced = LayoutBuilder.layout({
        permission: "CREATOR_WRITE",
        working: undefined,
        baseline: { data: TEST_LAYOUT, savedAt: undefined },
      });
      const manager = { ...makeMockLayoutManager(), supportsSharing: true, isOnline: true };
      manager.getLayouts.mockResolvedValue([]);
      manager.getLayout.mockResolvedValue(synced);
      manager.syncWithRemote.mockImplementation(async () => {
        manager.getLayouts.mockResolvedValue([synced]);
      });
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: undefined });
      mockUserProfile.setUserProfile.mockResolvedValue(undefined);

      const { result } = renderTest({ mockLayoutManager: manager, mockUserProfile });
      await waitFor(() => {
        expect(result.current.layoutState.selectedLayout?.id).toBe(synced.id);
      });
      expect(manager.saveNewLayout).not.toHaveBeenCalled();
    });

    it("waits five seconds in all for a server that doesn't answer", async () => {
      vi.useFakeTimers();
      try {
        let isBusy = true;
        const manager = {
          ...makeMockLayoutManager(),
          supportsSharing: true,
          isOnline: true,
          isBusy: vi.fn(() => isBusy),
        };
        manager.getLayouts.mockResolvedValue([]);
        manager.saveNewLayout.mockResolvedValue(LayoutBuilder.layout());
        manager.syncWithRemote.mockImplementation(async () => {
          await new Promise(() => {});
        });
        mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: undefined });
        renderTest({ mockLayoutManager: manager, mockUserProfile });
        await vi.advanceTimersByTimeAsync(3000);
        isBusy = false;
        await vi.advanceTimersByTimeAsync(1500);
        expect(manager.syncWithRemote).toHaveBeenCalled();
        expect(manager.saveNewLayout).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(700);
        expect(manager.saveNewLayout).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("automatic layout", () => {
    const AUTOMATIC: LayoutData = {
      ...TEST_LAYOUT,
      layout: { panels: ["map!auto1", "Plot!auto1"] },
      configById: { "map!auto1": {}, "Plot!auto1": {} },
    };

    const load = async (layout: Layout) => {
      mockLayoutManager.isBusy.mockReturnValue(false);
      mockLayoutManager.getLayouts.mockResolvedValue([layout]);
      mockLayoutManager.getLayout.mockResolvedValue(layout);
      mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: layout.id });
      const { result } = renderTest({ mockLayoutManager, mockUserProfile });
      await waitFor(() => {
        expect(result.current.layoutState.selectedLayout?.data).toBeDefined();
      });
      return result;
    };
    const untouched = () => ({
      ...LayoutBuilder.layout({ permission: "CREATOR_WRITE" }),
      working: undefined,
      syncInfo: undefined,
      baseline: { data: defaultLayout, savedAt: undefined },
    });

    it("follows the recording until the first edit", async () => {
      const result = await load(untouched());
      const { actions } = result.current;
      const selected = () => result.current.layoutState.selectedLayout;
      expect(selected()?.isAutomatic).toBe(true);

      act(() => {
        actions.showAutomaticLayout(AUTOMATIC);
      });
      expect(selected()?.data).toEqual({
        ...AUTOMATIC,
        playbackConfig: defaultLayout.playbackConfig,
      });
      expect(selected()?.edited).not.toBe(true);

      // What a panel picks by itself is no edit
      act(() => {
        actions.savePanelConfigs({
          configs: [{ id: "map!auto1", config: { zoom: 3 } }],
          fillsDefaults: true,
        });
      });
      expect(selected()?.data?.configById["map!auto1"]).toEqual({ zoom: 3 });
      expect(selected()?.isAutomatic).toBe(true);

      act(() => {
        actions.savePanelConfigs({ configs: [{ id: "map!auto1", config: { zoom: 5 } }] });
      });
      expect(selected()?.isAutomatic).toBe(false);
      const edited = selected()?.data;
      act(() => {
        actions.showAutomaticLayout({ ...AUTOMATIC, layout: { panels: ["Plot!auto1"] } });
      });
      expect(selected()?.data).toEqual(edited);
    });

    it("goes back to following recordings when the edits are undone", async () => {
      const result = await load(untouched());
      const { actions } = result.current;
      const selected = () => result.current.layoutState.selectedLayout;
      const other = { ...AUTOMATIC, layout: { panels: ["map!auto1"] } };
      act(() => {
        actions.showAutomaticLayout(other);
        actions.setPlaybackConfig({ speed: 2 });
        actions.showAutomaticLayout(AUTOMATIC);
        // There is no way back to the panels of the recording before
        actions.undoLayoutChange();
      });
      expect(selected()?.isAutomatic).toBe(true);
      expect(selected()?.data).toEqual({
        ...AUTOMATIC,
        playbackConfig: { ...defaultLayout.playbackConfig, speed: 2 },
      });

      act(() => {
        actions.closePanel({ id: "map!auto1" });
      });
      expect(selected()?.isAutomatic).toBe(false);
      act(() => {
        actions.undoLayoutChange();
      });
      expect(selected()?.isAutomatic).toBe(true);
      act(() => {
        actions.redoLayoutChange();
      });
      expect(selected()?.isAutomatic).toBe(false);
    });

    // The provider, storage and saving together, since each decides a part of what is kept
    describe("with stored layouts", () => {
      const start = async (stockDefault = defaultLayout) => {
        const layoutManager = new LayoutManager({
          local: new MockLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, [
            {
              ...untouched(),
              id: "default" as LayoutID,
              baseline: { data: stockDefault, savedAt: undefined },
            },
            {
              ...untouched(),
              id: "own" as LayoutID,
              baseline: { data: TEST_LAYOUT, savedAt: undefined },
            },
          ]),
          remote: undefined,
        });
        mockUserProfile.getUserProfile.mockResolvedValue({ currentLayoutId: "default" });
        mockUserProfile.setUserProfile.mockResolvedValue(undefined);
        const { result } = renderTest({
          mockLayoutManager: layoutManager,
          mockUserProfile,
          siblings: <CurrentLayoutLocalStorageSyncAdapter />,
        });
        const selected = () => result.current.layoutState.selectedLayout;
        await waitFor(() => {
          expect(selected()?.isAutomatic).toBe(true);
        });
        const { actions } = result.current;
        act(() => {
          actions.showAutomaticLayout(AUTOMATIC);
        });
        const stored = async () => {
          await act(async () => {
            flushPendingLayoutSave();
          });
          await waitFor(() => {
            expect(layoutManager.isBusy()).toBe(false);
          });
          return await layoutManager.getLayout("default" as LayoutID);
        };
        return { actions, layoutManager, selected, stored };
      };

      it("leaves the stored Default alone when another layout is selected", async () => {
        const { actions, selected, stored } = await start();
        await act(async () => {
          actions.setSelectedLayoutId("own" as LayoutID);
        });
        await waitFor(() => {
          expect(selected()).toMatchObject({ id: "own", loading: false });
        });
        expect((await stored())?.working).toBeUndefined();
      });

      it("stays someone's own after an explicit save, also when edits are undone", async () => {
        const { actions, layoutManager, selected, stored } = await start();
        act(() => {
          actions.closePanel({ id: "map!auto1" });
        });
        const edited = selected()?.data;
        expect((await stored())?.working?.data).toEqual(edited);
        await act(async () => {
          await layoutManager.overwriteLayout({ id: "default" as LayoutID });
        });
        act(() => {
          actions.undoLayoutChange();
        });
        expect(selected()?.isAutomatic).toBe(false);
        expect(selected()?.data?.layout).toEqual(AUTOMATIC.layout);
        const layout = await stored();
        expect(layout?.baseline.data).toEqual(edited);
        expect(layout?.working?.data.layout).toEqual(AUTOMATIC.layout);
      });

      it("shows what another tab saved instead of storing the automatic panels over it", async () => {
        const { actions, layoutManager, selected, stored } = await start();
        const saved = { ...TEST_LAYOUT, version: 5 };
        await act(async () => {
          await layoutManager.updateLayout({
            id: "default" as LayoutID,
            name: undefined,
            data: saved,
          });
          await layoutManager.overwriteLayout({ id: "default" as LayoutID });
        });
        expect(selected()).toMatchObject({ data: saved, isAutomatic: false });
        act(() => {
          actions.showAutomaticLayout(AUTOMATIC);
        });
        expect(selected()?.data).toEqual(saved);
        const layout = await stored();
        expect(layout?.baseline.data).toEqual(saved);
        expect(layout?.working).toBeUndefined();
      });

      it("shows another tab's unsaved edits instead of storing a speed change over them", async () => {
        const { actions, layoutManager, selected, stored } = await start();
        const edited = { ...TEST_LAYOUT, version: 5 };
        await act(async () => {
          await layoutManager.updateLayout({
            id: "default" as LayoutID,
            name: undefined,
            data: edited,
          });
        });
        expect(selected()).toMatchObject({ data: edited, isAutomatic: false });
        act(() => {
          actions.setPlaybackConfig({ speed: 3 });
        });
        expect((await stored())?.working?.data).toEqual({
          ...edited,
          playbackConfig: { speed: 3 },
        });
      });

      it("stays automatic when its own edit is stored only after it was undone", async () => {
        const { actions, layoutManager, selected } = await start();
        act(() => {
          actions.closePanel({ id: "map!auto1" });
        });
        const edited = selected()!.data!;
        act(() => {
          actions.undoLayoutChange();
        });
        await act(async () => {
          await layoutManager.updateLayout({
            id: "default" as LayoutID,
            name: undefined,
            data: edited,
          });
        });
        expect(selected()?.isAutomatic).toBe(true);
        expect(selected()?.data?.layout).toEqual(AUTOMATIC.layout);
      });

      it("has no speed change to undo", async () => {
        const { actions, selected } = await start();
        act(() => {
          actions.setPlaybackConfig({ speed: 3 });
          actions.savePanelConfigs({
            configs: [{ id: "map!auto1", config: { zoom: 3 } }],
            fillsDefaults: true,
          });
          actions.undoLayoutChange();
        });
        expect(selected()).toMatchObject({
          isAutomatic: true,
          data: { playbackConfig: { speed: 3 } },
        });
      });

      it("undoes a variable set for a panel outside of the layout", async () => {
        const { actions, selected } = await start();
        const before = selected()?.data?.globalVariables;
        act(() => {
          actions.savePanelConfigs({ configs: [], globalVariables: { tolerance: 5 } });
        });
        expect(selected()).toMatchObject({
          isAutomatic: false,
          data: { globalVariables: { tolerance: 5 } },
        });
        act(() => {
          actions.undoLayoutChange();
        });
        expect(selected()?.data?.globalVariables).toEqual(before);
      });

      it("stays automatic when another tab is shown, but not when tabs change", async () => {
        const { actions, selected, stored } = await start();
        const tabs = [{ title: "A" }, { title: "B" }];
        const save = (config: PanelConfig) => {
          act(() => {
            actions.savePanelConfigs({ configs: [{ id: "Tab!auto1", config }] });
          });
        };
        act(() => {
          actions.showAutomaticLayout({
            ...AUTOMATIC,
            layout: { panels: ["Tab!auto1"] },
            configById: { "Tab!auto1": { activeTabIdx: 0, tabs } },
          });
        });
        save({ activeTabIdx: 1 });
        expect(selected()).toMatchObject({
          isAutomatic: true,
          data: { configById: { "Tab!auto1": { activeTabIdx: 1, tabs } } },
        });
        expect((await stored())?.working).toBeUndefined();

        save({ activeTabIdx: 0, tabs: tabs.slice(0, 1) });
        expect(selected()?.isAutomatic).toBe(false);
      });

      it("keeps an automatic layout out of the stored history until the first edit", async () => {
        const { actions } = await start();
        expect(saveLayoutHistory).not.toHaveBeenCalled();
        act(() => {
          actions.closePanel({ id: "map!auto1" });
        });
        expect(saveLayoutHistory).toHaveBeenCalled();
      });

      it("follows recordings again after a revert while the layout loads", async () => {
        let finishLoad: (value: undefined) => void = () => {};
        const { actions, layoutManager, selected } = await start();
        await act(async () => {
          await layoutManager.updateLayout({
            id: "default" as LayoutID,
            name: undefined,
            data: TEST_LAYOUT,
          });
        });
        vi.mocked(loadLayoutHistory).mockReturnValueOnce(
          new Promise((resolve) => {
            finishLoad = resolve;
          }),
        );
        vi.mocked(loadLayoutHistory).mockClear();
        await act(async () => {
          actions.setSelectedLayoutId("default" as LayoutID);
        });
        await waitFor(() => {
          expect(loadLayoutHistory).toHaveBeenCalled();
        });
        await act(async () => {
          await layoutManager.revertLayout({ id: "default" as LayoutID });
        });
        await act(async () => {
          finishLoad(undefined);
        });
        expect(selected()).toMatchObject({ loading: false, isAutomatic: true });
      });

      it("treats a Default stored with the earlier grid as untouched", async () => {
        const earlier: LayoutData = {
          ...defaultLayout,
          configById: {
            ...defaultLayout.configById,
            "3D!18i6zy7": {
              layers: {
                "845139cb-26bc-40b3-8161-8ab60af4baf5": {
                  visible: true,
                  frameLocked: true,
                  label: "Grid",
                  instanceId: "845139cb-26bc-40b3-8161-8ab60af4baf5",
                  layerId: "foxglove.Grid",
                  size: 10,
                  divisions: 10,
                  lineWidth: 1,
                  color: "#248eff",
                  position: [0, 0, 0],
                  rotation: [0, 0, 0],
                  order: 1,
                },
              },
            },
          },
        };
        const { actions, selected, stored } = await start(earlier);
        act(() => {
          actions.closePanel({ id: "map!auto1" });
        });
        expect((await stored())?.working).toBeDefined();
        act(() => {
          actions.undoLayoutChange();
        });
        expect(selected()?.isAutomatic).toBe(true);
        // Not shown as edited either
        const layout = await stored();
        expect(layout?.working).toBeUndefined();
        expect(layout?.baseline.data).toEqual(earlier);
      });

      it("brings edits back when a revert is undone", async () => {
        const { actions, layoutManager, selected, stored } = await start();
        act(() => {
          actions.closePanel({ id: "map!auto1" });
        });
        const edited = selected()?.data;
        await stored();
        await act(async () => {
          await layoutManager.revertLayout({ id: "default" as LayoutID });
        });
        expect(selected()?.isAutomatic).toBe(true);
        act(() => {
          actions.showAutomaticLayout(AUTOMATIC);
        });
        expect(selected()?.data?.layout).toEqual(AUTOMATIC.layout);
        act(() => {
          actions.undoLayoutChange();
        });
        expect(selected()?.data).toEqual(edited);
        expect(selected()?.isAutomatic).toBe(false);
      });
    });

    it.each([
      ["edited", { working: { data: TEST_LAYOUT, savedAt: undefined } }],
      ["shared", { permission: "ORG_WRITE" as const }],
      ["someone's own", { baseline: { data: TEST_LAYOUT, savedAt: undefined } }],
    ])("leaves an %s layout alone", async (_name, changes) => {
      const result = await load({ ...untouched(), ...changes });
      const before = result.current.layoutState.selectedLayout?.data;
      act(() => {
        result.current.actions.showAutomaticLayout(AUTOMATIC);
      });
      expect(result.current.layoutState.selectedLayout?.isAutomatic).toBe(false);
      expect(result.current.layoutState.selectedLayout?.data).toEqual(before);
    });
  });
});
