/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, render } from "@testing-library/react";
import type { Mock } from "vitest";

import {
  CurrentLayoutLocalStorageSyncAdapter,
  flushPendingLayoutSave,
  selectIsEdited,
  selectLayoutData,
  selectLayoutId,
} from "@digitalis/suite-base/components/CurrentLayoutLocalStorageSyncAdapter";
import {
  LayoutData,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import MockLayoutManager from "@digitalis/suite-base/services/LayoutManager/MockLayoutManager";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", async () => {
  const originalModule = await vi.importActual(
    "@digitalis/suite-base/context/CurrentLayoutContext",
  );
  return {
    __esModule: true,
    ...originalModule,
    useCurrentLayoutActions: vi.fn(),
    useCurrentLayoutSelector: vi.fn(),
  };
});

vi.mock("@digitalis/suite-base/context/LayoutManagerContext", async () => {
  const originalModule = await vi.importActual(
    "@digitalis/suite-base/context/LayoutManagerContext",
  );
  return {
    __esModule: true,
    ...originalModule,
    useLayoutManager: vi.fn(),
  };
});

describe("CurrentLayoutLocalStorageSyncAdapter", () => {
  const mockGetCurrentLayoutState = vi.fn();
  const mockLayoutManager = new MockLayoutManager();
  const mockLayoutData: LayoutData = LayoutBuilder.layout().baseline.data;
  const mockLayoutId = LayoutBuilder.layoutId();

  beforeEach(() => {
    vi.clearAllMocks();
    (useCurrentLayoutActions as Mock).mockReturnValue({
      getCurrentLayoutState: mockGetCurrentLayoutState,
    });
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) => {
      if (selector === selectLayoutData) {
        return mockLayoutData;
      }
      if (selector === selectLayoutId) {
        return mockLayoutId;
      }
      return undefined;
    });
    (useLayoutManager as Mock).mockReturnValue(mockLayoutManager);
  });

  afterEach(() => {
    // Only spies (vi.spyOn); the module mocks stay
    vi.restoreAllMocks();
  });

  const readEdited = (selector: unknown, data: LayoutData) =>
    selector === selectLayoutData
      ? data
      : selector === selectLayoutId
        ? mockLayoutId
        : selector === selectIsEdited
          ? true
          : undefined;

  function renderComponent() {
    // A fresh element each time, so React re-renders the adapter instead of bailing out.
    const component = () => (
      <MockCurrentLayoutProvider>
        <CurrentLayoutLocalStorageSyncAdapter />
      </MockCurrentLayoutProvider>
    );
    const renderObj = render(component());

    return {
      ...renderObj,
      rerender: () => {
        renderObj.rerender(component());
      },
    };
  }

  it("writes a pending edit at once when flushed, without waiting for the debounce", async () => {
    const { rerender } = renderComponent();
    const modifiedData = { ...mockLayoutData, modified: true };
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) =>
      readEdited(selector, modifiedData),
    );
    await act(async () => {
      rerender();
    });
    expect(mockLayoutManager.updateLayout).not.toHaveBeenCalled();

    let pending = false;
    await act(async () => {
      pending = flushPendingLayoutSave();
    });

    expect(pending).toBe(true);
    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: modifiedData }),
    );
    expect(flushPendingLayoutSave()).toBe(false); // nothing left
  });

  it("stores only the playback speed of an automatic layout, also after undoing an edit", async () => {
    let state: LayoutState;
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) => selector(state));
    const show = (speed: number, { isAutomatic } = { isAutomatic: true }) => {
      const data = { ...mockLayoutData, playbackConfig: { speed } };
      state = { selectedLayout: { id: mockLayoutId, data, isAutomatic, edited: true } };
    };
    show(1);
    const { rerender } = renderComponent();
    const stored = async () => {
      await act(async () => {
        rerender();
      });
      await act(async () => {
        flushPendingLayoutSave();
      });
      const calls = mockLayoutManager.updateLayout.mock.calls.map(([update]) => update.data);
      mockLayoutManager.updateLayout.mockClear();
      return calls;
    };

    show(1);
    expect(await stored()).toEqual([]);
    show(2);
    expect(await stored()).toEqual([{ ...defaultLayout, playbackConfig: { speed: 2 } }]);
    show(2, { isAutomatic: false });
    expect(await stored()).toEqual([{ ...mockLayoutData, playbackConfig: { speed: 2 } }]);
    show(2);
    expect(await stored()).toEqual([{ ...defaultLayout, playbackConfig: { speed: 2 } }]);
  });

  it("never stores an automatic layout's panels while another layout loads", async () => {
    let state: LayoutState = {
      selectedLayout: { id: mockLayoutId, data: mockLayoutData, isAutomatic: true },
    };
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) => selector(state));
    const { rerender } = renderComponent();
    state = {
      selectedLayout: { id: LayoutBuilder.layoutId(), data: mockLayoutData, loading: true },
    };
    await act(async () => {
      rerender();
    });
    await act(async () => {
      flushPendingLayoutSave();
    });
    expect(mockLayoutManager.updateLayout).not.toHaveBeenCalled();
  });

  it("writes a pending edit when the page is hidden for a reload or close", async () => {
    const { rerender } = renderComponent();
    const modifiedData = { ...mockLayoutData, modified: true };
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) =>
      readEdited(selector, modifiedData),
    );
    await act(async () => {
      rerender();
    });
    expect(mockLayoutManager.updateLayout).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: modifiedData }),
    );
  });

  it("writes a pending edit when a sync is about to replace layouts", async () => {
    const { rerender } = renderComponent();
    const modifiedData = { ...mockLayoutData, modified: true };
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) =>
      readEdited(selector, modifiedData),
    );
    await act(async () => {
      rerender();
    });
    expect(mockLayoutManager.updateLayout).not.toHaveBeenCalled();

    const [, saveEdits] = mockLayoutManager.on.mock.calls.find(([name]) => name === "saveedits")!;
    saveEdits();
    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: modifiedData }),
    );
  });

  it("saves the edit even when localStorage is full", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const { rerender } = renderComponent();
    const modifiedData = { ...mockLayoutData, modified: true };
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) =>
      readEdited(selector, modifiedData),
    );
    await act(async () => {
      rerender();
    });
    await act(async () => {
      flushPendingLayoutSave();
    });

    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: modifiedData }),
    );
  });

  it("sends new layout data to layoutManager after initial load", async () => {
    // Given
    mockGetCurrentLayoutState.mockReturnValue({
      selectedLayout: { id: mockLayoutId, data: mockLayoutData },
    });

    // When
    const { rerender } = renderComponent();

    // Verify initial call was skipped
    expect(mockLayoutManager.updateLayout).not.toHaveBeenCalled();

    // Now simulate a data change by updating the mock to return different data
    const modifiedData = { ...mockLayoutData, modified: true };

    (useCurrentLayoutSelector as Mock).mockImplementation((selector) =>
      readEdited(selector, modifiedData),
    );

    // Force a re-render to trigger useAsync with new data
    await act(async () => {
      rerender();
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300)); // Wait for debounce
    });

    // Then - should be called on the second execution
    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: modifiedData }),
    );
  });

  it("saves an edit made just before switching layouts to the layout it was made in", async () => {
    const { rerender } = renderComponent();
    const select = (id: string, data: LayoutData, { edited }: { edited: boolean }) => {
      const state = { selectedLayout: { id, data, edited } } as LayoutState;
      (useCurrentLayoutSelector as Mock).mockImplementation((selector) => selector(state));
    };

    // An edit, then a switch to another layout within the debounce
    const editedData = { ...mockLayoutData, modified: true };
    select(mockLayoutId, editedData, { edited: true });
    await act(async () => {
      rerender();
    });
    select(
      "other-layout",
      { ...mockLayoutData, globalVariables: { other: true } },
      { edited: false },
    );
    await act(async () => {
      rerender();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    // The edit lands on the first layout; loading the second is not an edit
    expect(mockLayoutManager.updateLayout).toHaveBeenCalledTimes(1);
    expect(mockLayoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: mockLayoutId, data: editedData }),
    );
  });

  it("doesn't store values that panels only filled in, unless an edit is pending", async () => {
    let state: LayoutState;
    (useCurrentLayoutSelector as Mock).mockImplementation((selector) => selector(state));
    const show = (data: LayoutData, { edited }: { edited: boolean }) => {
      state = { selectedLayout: { id: mockLayoutId, data, edited } };
    };
    show(mockLayoutData, { edited: false });
    const { rerender } = renderComponent();
    const update = async () => {
      await act(async () => {
        rerender();
      });
    };

    show({ ...mockLayoutData, globalVariables: { filled: true } }, { edited: false });
    await update();
    expect(flushPendingLayoutSave()).toBe(false);

    // An edit that is reverted before it was stored
    show({ ...mockLayoutData, globalVariables: { edited: true } }, { edited: true });
    await update();
    const reverted = { ...mockLayoutData };
    show(reverted, { edited: false });
    await update();
    await act(async () => {
      flushPendingLayoutSave();
    });
    expect(mockLayoutManager.updateLayout.mock.calls.map(([{ data }]) => data)).toEqual([reverted]);
  });
});
