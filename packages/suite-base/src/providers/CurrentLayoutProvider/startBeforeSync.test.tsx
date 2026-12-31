/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { CurrentLayoutLocalStorageSyncAdapter } from "@digitalis/suite-base/components/CurrentLayoutLocalStorageSyncAdapter";
import {
  LayoutData,
  LayoutID,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import LayoutManagerContext from "@digitalis/suite-base/context/LayoutManagerContext";
import { SharedRootContext } from "@digitalis/suite-base/context/SharedRootContext";
import { UserProfileStorageContext } from "@digitalis/suite-base/context/UserProfileStorageContext";
import CurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider";
import { ISO8601Timestamp, Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import { IRemoteLayoutFavoritesStorage } from "@digitalis/suite-base/services/IRemoteLayoutFavoritesStorage";
import {
  IRemoteLayoutStorage,
  RemoteLayout,
} from "@digitalis/suite-base/services/IRemoteLayoutStorage";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutStorage from "@digitalis/suite-base/services/MockLayoutStorage";

vi.mock("@digitalis/suite-base/services/layoutHistoryStorage", () => ({
  loadLayoutHistory: vi.fn(async () => undefined),
  saveLayoutHistory: vi.fn(),
  deleteLayoutHistory: vi.fn(async () => {}),
}));

const OLD = "2026-01-01T00:00:00.000Z" as ISO8601Timestamp;
const NEW = "2026-01-02T00:00:00.000Z" as ISO8601Timestamp;
const PANEL = "Plot!a";

const titled = (title: string): LayoutData => ({
  layout: { panels: [PANEL] },
  configById: { [PANEL]: { title } },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
});

const remoteLayout = (id: string, title: string, savedAt: ISO8601Timestamp): RemoteLayout => ({
  id: id as LayoutID,
  externalId: id,
  name: id,
  permission: "ORG_WRITE",
  organizationId: "org",
  data: titled(title),
  savedAt,
});

const storedLayout = (id: string, title: string): Layout => {
  const { data, savedAt, ...layout } = remoteLayout(id, title, OLD);
  return {
    ...layout,
    baseline: { data, savedAt },
    working: undefined,
    syncInfo: { status: "tracked", lastRemoteSavedAt: savedAt },
  };
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const pause = async (ms: number) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

const selectLayout = (state: LayoutState) => state.selectedLayout;

/** The app starting on the stored layout "shown", while the server's answers are held back. */
function start({ remoteFavorites }: { remoteFavorites?: IRemoteLayoutFavoritesStorage } = {}) {
  const shared = deferred<RemoteLayout[]>();
  const personal = deferred<RemoteLayout[]>();
  const userProfile = {
    getUserProfile: async () => ({ currentLayoutId: "shown" as LayoutID }),
    setUserProfile: async () => {},
  };
  const manager = new LayoutManager({
    local: new MockLayoutStorage(LayoutManager.REMOTE_STORAGE_NAMESPACE_PREFIX + "me", [
      storedLayout("shown", "old"),
      storedLayout("other", "other"),
    ]),
    remote: {
      workspace: "me",
      personalLayouts: "write",
      getLayouts: async () => await shared.promise,
      getPersonalLayouts: async () => await personal.promise,
    } as Partial<IRemoteLayoutStorage> as IRemoteLayoutStorage,
    userProfile,
    remoteFavorites,
  });
  manager.setOnline({ online: true });
  const sync = manager.syncWithRemote(new AbortController().signal);
  const { result } = renderHook(
    () => ({
      actions: useCurrentLayoutActions(),
      selected: useCurrentLayoutSelector(selectLayout),
    }),
    {
      wrapper: ({ children }) => (
        <SharedRootContext.Provider
          value={{ deepLinks: [], dataSources: [], extensionLoaders: [], appParameters: {} }}
        >
          <LayoutManagerContext.Provider value={manager}>
            <UserProfileStorageContext.Provider value={userProfile}>
              <CurrentLayoutProvider>
                <CurrentLayoutLocalStorageSyncAdapter />
                {children}
              </CurrentLayoutProvider>
            </UserProfileStorageContext.Provider>
          </LayoutManagerContext.Provider>
        </SharedRootContext.Provider>
      ),
    },
  );
  return {
    shared,
    personal,
    finishSync: async () => {
      await act(async () => {
        await sync;
      });
      // Longer than any save waits
      await pause(600);
    },
    stored: async () => await manager.getLayout("shown" as LayoutID),
    actions: () => result.current.actions,
    selectedId: () => result.current.selected?.id,
    title: () => result.current.selected?.data?.configById[PANEL]?.title,
  };
}

const NEWER = [remoteLayout("shown", "new", NEW), remoteLayout("other", "other", OLD)];

describe("CurrentLayoutProvider starting before the first sync is done", () => {
  it("takes the newer version when panels only filled in their defaults", async () => {
    const app = start();
    await waitFor(() => {
      expect(app.title()).toBe("old");
    });
    act(() => {
      app.actions().savePanelConfigs({
        configs: [{ id: PANEL, config: { title: "old", legend: true } }],
        fillsDefaults: true,
      });
    });
    app.shared.resolve(NEWER);
    // The sync goes on for longer than a save waits
    await pause(400);
    app.personal.resolve([]);
    await app.finishSync();

    expect(app.title()).toBe("new");
    expect((await app.stored())?.working).toBeUndefined();
  });

  it("keeps an edit made right before the sync ends", async () => {
    const app = start();
    await waitFor(() => {
      expect(app.title()).toBe("old");
    });
    app.personal.resolve([]);
    act(() => {
      app.actions().savePanelConfigs({ configs: [{ id: PANEL, config: { title: "mine" } }] });
    });
    app.shared.resolve(NEWER);
    await app.finishSync();

    expect(app.title()).toBe("mine");
    expect((await app.stored())?.working?.data.configById[PANEL]).toEqual({ title: "mine" });
  });

  it("opens another layout when the sync deletes the stored one while the favorites load", async () => {
    const favorites = deferred<string[]>();
    const app = start({
      remoteFavorites: {
        getFavoriteLayoutIds: async () => await favorites.promise,
        addFavoriteLayout: async () => {},
        removeFavoriteLayout: async () => {},
      },
    });
    app.shared.resolve([remoteLayout("other", "other", OLD)]);
    app.personal.resolve([]);
    await app.finishSync();
    favorites.resolve([]);
    await waitFor(() => {
      expect(app.selectedId()).toBe("other");
    });
  });
});
