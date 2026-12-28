/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { useShowOverview } from "@digitalis/suite-base/components/LayoutTemplates";
import {
  LayoutID,
  useCurrentLayoutActions,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import {
  defaultLayout,
  isUntouchedDefault,
} from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutStorage from "@digitalis/suite-base/services/MockLayoutStorage";
import { LayoutTemplateResult } from "@digitalis/suite-base/util/layoutTemplates";

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", async (original) => ({
  ...(await original<object>()),
  useCurrentLayoutActions: vi.fn(),
}));

const RESULT: LayoutTemplateResult = { data: defaultLayout, topics: [] };

describe("useShowOverview", () => {
  async function setUp() {
    const layoutManager = new LayoutManager({
      local: new MockLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []),
      remote: undefined,
    });
    const save = async (name: string, data = defaultLayout) =>
      await layoutManager.saveNewLayout({ name, data, permission: "CREATOR_WRITE" });
    // One someone made
    const own = await save("Overview", { ...defaultLayout, configById: {} });
    const setSelectedLayoutId = vi.fn<(id: LayoutID | undefined) => void>();
    vi.mocked(useCurrentLayoutActions).mockReturnValue({ setSelectedLayoutId } as never);
    const { result } = renderHook(useShowOverview, {
      wrapper: ({ children }) => (
        <LayoutManagerContext.Provider value={layoutManager}>
          {children}
        </LayoutManagerContext.Provider>
      ),
    });
    const show = async () => {
      await act(async () => {
        await result.current(RESULT);
      });
      return setSelectedLayoutId.mock.lastCall![0];
    };
    return { layoutManager, save, own, show };
  }

  it("goes back to the untouched default", async () => {
    const { layoutManager, save, show } = await setUp();
    const { id } = await save("Default");
    expect(await show()).toBe(id);
    expect(await layoutManager.getLayouts()).toHaveLength(2);
  });

  it("makes one layout that follows recordings, under a free name, and uses it again", async () => {
    const { layoutManager, own, show } = await setUp();
    const id = await show();
    expect(await show()).toBe(id);
    const layouts = await layoutManager.getLayouts();
    expect(layouts.map(({ name }) => name).sort()).toEqual(["Overview", "Overview 2"]);
    expect(isUntouchedDefault(layouts.find((layout) => layout.id === id)!)).toBe(true);
    expect(layouts).toContainEqual(own);
  });
});
