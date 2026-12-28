/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, render, waitFor } from "@testing-library/react";
import { SnackbarProvider } from "notistack";

import { CurrentLayoutLocalStorageSyncAdapter } from "@digitalis/suite-base/components/CurrentLayoutLocalStorageSyncAdapter";
import {
  CurrentLayoutActions,
  LayoutData,
  LayoutID,
  useCurrentLayoutActions,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import { SharedRootContext } from "@digitalis/suite-base/context/SharedRootContext";
import { UserProfileStorageContext } from "@digitalis/suite-base/context/UserProfileStorageContext";
import CurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutStorage from "@digitalis/suite-base/services/MockLayoutStorage";

const PANEL = "RawMessages!a";
const data: LayoutData = {
  configById: { [PANEL]: {} },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: { panels: [PANEL] },
  version: 2,
};

/** The provider, the adapter that saves edits and the real layout manager, with two layouts. */
async function setup() {
  const layoutManager = new LayoutManager({
    local: new MockLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []),
    remote: undefined,
  });
  const ids: LayoutID[] = [];
  for (const name of ["one", "two"]) {
    const { id } = await layoutManager.saveNewLayout({ name, data, permission: "CREATOR_WRITE" });
    ids.push(id);
  }
  let actions: CurrentLayoutActions | undefined;
  const Child = () => {
    actions = useCurrentLayoutActions();
    return <CurrentLayoutLocalStorageSyncAdapter />;
  };
  await act(async () => {
    render(
      <SharedRootContext.Provider
        value={{ deepLinks: [], dataSources: [], extensionLoaders: [], appParameters: {} }}
      >
        <SnackbarProvider>
          <LayoutManagerContext.Provider value={layoutManager}>
            <UserProfileStorageContext.Provider
              value={{
                getUserProfile: async () => ({ currentLayoutId: ids[0] }),
                setUserProfile: async () => {},
              }}
            >
              <CurrentLayoutProvider>
                <Child />
              </CurrentLayoutProvider>
            </UserProfileStorageContext.Provider>
          </LayoutManagerContext.Provider>
        </SnackbarProvider>
      </SharedRootContext.Provider>,
    );
  });
  const select = async (id: LayoutID) => {
    await act(async () => {
      actions!.setSelectedLayoutId(id);
    });
    await waitFor(() => {
      expect(actions!.getCurrentLayoutState().selectedLayout).toMatchObject({ id, loading: false });
    });
  };
  await select(ids[0]!);
  return {
    ids,
    select,
    layoutManager,
    actions: actions!,
    saveConfig: (config: Record<string, unknown>, options?: { fillsDefaults: boolean }) => {
      act(() => {
        actions!.savePanelConfigs({ configs: [{ id: PANEL, config }], ...options });
      });
    },
    /** The edited copy in the storage, after the longest time a save can wait. */
    saved: async (id: LayoutID) => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
      });
      return (await layoutManager.getLayout(id))?.working?.data;
    },
  };
}

describe("saving layout edits", () => {
  it("saves the first value of a setting, but no default a panel filled in", async () => {
    const { ids, saveConfig, saved, actions } = await setup();
    saveConfig({ topicPath: "" }, { fillsDefaults: true });
    expect(await saved(ids[0]!)).toBeUndefined();

    saveConfig({ topicPath: "/odom" });
    expect((await saved(ids[0]!))?.configById[PANEL]).toEqual({ topicPath: "/odom" });

    act(() => {
      actions.undoLayoutChange();
    });
    expect(await saved(ids[0]!)).toBeUndefined();
  });

  it("shows no edit after undoing one from before the layout was opened again", async () => {
    const { ids, select, saveConfig, saved, actions } = await setup();
    saveConfig({ topicPath: "" }, { fillsDefaults: true });
    saveConfig({ topicPath: "/odom" });
    expect(await saved(ids[0]!)).toBeDefined();
    await select(ids[1]!);
    await select(ids[0]!);
    act(() => {
      actions.undoLayoutChange();
    });
    expect(await saved(ids[0]!)).toBeUndefined();
  });

  it("saves a panel's own value once the user picks it or saved another one", async () => {
    const { ids, saveConfig, saved, layoutManager, actions } = await setup();
    const id = ids[0]!;
    saveConfig({ topicPath: "/saved" });
    await saved(id);
    await act(async () => {
      await layoutManager.overwriteLayout({ id });
    });
    saveConfig({ topicPath: "/auto" }, { fillsDefaults: true });
    expect(await saved(id)).toBeUndefined();
    saveConfig({ topicPath: "/other" });
    saveConfig({ topicPath: "/auto" });
    expect((await saved(id))?.configById[PANEL]).toEqual({ topicPath: "/auto" });

    // Undo goes back to the panel's value, which is no longer the saved one
    act(() => {
      actions.undoLayoutChange();
    });
    saveConfig({ topicPath: "/other" });
    await saved(id);
    await act(async () => {
      await layoutManager.overwriteLayout({ id });
    });
    saveConfig({ topicPath: "/auto" });
    expect((await saved(id))?.configById[PANEL]).toEqual({ topicPath: "/auto" });
  });

  it("saves undoing an edit that was saved over a panel's own value", async () => {
    const { ids, saveConfig, saved, layoutManager, actions } = await setup();
    const id = ids[0]!;
    saveConfig({ request: "{}" }, { fillsDefaults: true });
    saveConfig({ request: "mine" });
    await saved(id);
    await act(async () => {
      await layoutManager.overwriteLayout({ id });
    });
    act(() => {
      actions.undoLayoutChange();
    });
    expect((await saved(id))?.configById[PANEL]).toEqual({ request: "{}" });
  });

  it("saves an edit made right after switching layouts", async () => {
    const { ids, select, saved, actions } = await setup();
    await select(ids[1]!);
    act(() => {
      actions.setPlaybackConfig({ speed: 2 });
    });
    expect((await saved(ids[1]!))?.playbackConfig.speed).toBe(2);
    expect(await saved(ids[0]!)).toBeUndefined();
  });
});
