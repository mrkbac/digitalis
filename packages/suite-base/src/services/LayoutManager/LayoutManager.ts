// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import EventEmitter from "eventemitter3";
import * as _ from "lodash-es";

import { MutexLocked } from "@digitalis/den/async";
import Logger from "@digitalis/log";
import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { UserProfileStorage } from "@digitalis/suite-base/context/UserProfileStorageContext";
import {
  ILayoutManager,
  LayoutFavorites,
  LayoutManagerChangeEvent,
  LayoutManagerEventTypes,
  SetOnlineProps,
} from "@digitalis/suite-base/services/ILayoutManager";
import {
  ILayoutStorage,
  ISO8601Timestamp,
  Layout,
  LayoutPermission,
  layoutAppearsDeleted,
  layoutIsShared,
  layoutPermissionIsShared,
} from "@digitalis/suite-base/services/ILayoutStorage";
import { IRemoteLayoutFavoritesStorage } from "@digitalis/suite-base/services/IRemoteLayoutFavoritesStorage";
import {
  IRemoteLayoutStorage,
  RemoteLayout,
} from "@digitalis/suite-base/services/IRemoteLayoutStorage";
import computeLayoutSyncOperations, {
  SyncOperation,
} from "@digitalis/suite-base/services/LayoutManager/utils/computeLayoutSyncOperations";
import { isLayoutEqual } from "@digitalis/suite-base/services/LayoutManager/utils/isLayoutEqual";
import {
  PersonalSyncOperation,
  planPersonalSync,
} from "@digitalis/suite-base/services/LayoutManager/utils/planPersonalSync";
import { updateOrFetchLayout } from "@digitalis/suite-base/services/LayoutManager/utils/updateOrFetchLayouts";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";

import { migratePanelsState } from "../migrateLayout";
import { NamespacedLayoutStorage } from "./NamespacedLayoutStorage";
import { readStoredFavorites, writeStoredFavorites } from "./utils/storedFavorites";

const log = Logger.getLogger(__filename);

export type SaveNewLayout = {
  name: string;
  data: LayoutData;
  permission: LayoutPermission;
  from?: string;
  /** See Layout.untrusted */
  untrusted?: boolean;
  /** Organization to save a shared layout in (organization API only). */
  organizationId?: string;
};

type LayoutUpdate = {
  id: LayoutID;
  name: string | undefined;
  data: LayoutData | undefined;
  filledDefaults?: LayoutData["configById"];
};

function updateIds(
  ids: ReadonlySet<string>,
  id: string,
  { included }: { included: boolean },
): ReadonlySet<string> {
  if (ids.has(id) === included) {
    return ids;
  }
  const next = new Set(ids);
  if (included) {
    next.add(id);
  } else {
    next.delete(id);
  }
  return next;
}

type FavoriteKind = keyof LayoutFavorites;

export default class LayoutManager implements ILayoutManager {
  public static readonly LOCAL_STORAGE_NAMESPACE = "local";
  public static readonly REMOTE_STORAGE_NAMESPACE_PREFIX = "remote-";
  public readonly supportsSharing: boolean;
  public isOnline = false;
  public error: Error | undefined = undefined;
  public favorites: LayoutFavorites = { personal: new Set(), shared: new Set() };

  private emitter = new EventEmitter<LayoutManagerEventTypes>();
  private busyCount = 0;
  /**
   * All access to storage is wrapped in a mutex to prevent multi-step operations (such as reading
   * and then writing a single layout, or writing one and deleting another) from getting
   * interleaved.
   */
  private local: MutexLocked<NamespacedLayoutStorage>;
  private remote: IRemoteLayoutStorage | undefined;
  /** Ensures at most one sync operation is in progress at a time */
  private currentSync?: Promise<void>;

  /** Running calls of updateLayout. */
  private updates = new Set<LayoutUpdate>();

  /** Stores the favorites of personal layouts, which only exist locally. */
  private userProfile: UserProfileStorage | undefined;
  /** Stores the favorites of shared layouts. */
  private remoteFavorites: IRemoteLayoutFavoritesStorage | undefined;
  private personalFavoritesLoad?: Promise<void>;
  private remoteFavoritesLoad: Promise<void> = Promise.resolve();
  /** Generations of the last started and last applied loads of remote favorites. */
  private remoteFavoritesRequestedGeneration = 0;
  private remoteFavoritesAppliedGeneration = 0;
  /** Favorites as last loaded from or written to their storage. Failed writes roll back to it. */
  private savedFavorites: LayoutFavorites = { personal: new Set(), shared: new Set() };
  /** Whether there are remote favorites to start with, from the server or as last stored here. */
  private hasRemoteFavorites = false;
  /** The last write per layout. Each write waits for the previous one of its layout. */
  private favoriteWrites: Record<FavoriteKind, Map<string, Promise<void>>> = {
    personal: new Map(),
    shared: new Map(),
  };
  /**
   * The writes saved while each load of remote favorites is running, by external id. The load's
   * response may predate them, so they take precedence over it.
   */
  private remoteFavoriteLoads = new Set<Map<string, boolean>>();

  public constructor({
    local,
    remote,
    userProfile,
    remoteFavorites,
  }: {
    local: ILayoutStorage;
    remote: IRemoteLayoutStorage | undefined;
    /** Without it, personal layouts cannot be marked as favorite. */
    userProfile?: UserProfileStorage;
    /** Without it, shared layouts cannot be marked as favorite. */
    remoteFavorites?: IRemoteLayoutFavoritesStorage;
  }) {
    this.local = new MutexLocked(
      // No in-memory copy: other tabs write the same storage, so every read goes to it.
      new NamespacedLayoutStorage(
        local,
        remote
          ? LayoutManager.REMOTE_STORAGE_NAMESPACE_PREFIX + remote.workspace
          : LayoutManager.LOCAL_STORAGE_NAMESPACE,
        {
          migrateUnnamespacedLayouts: true,

          // Convert existing local layouts into cloud personal layouts
          importFromNamespace: remote ? LayoutManager.LOCAL_STORAGE_NAMESPACE : undefined,
        },
      ),
    );
    this.remote = remote;
    this.supportsSharing = remote != undefined;
    this.userProfile = userProfile;
    this.remoteFavorites = remoteFavorites;
    const shared = remote && remoteFavorites ? readStoredFavorites(remote.workspace) : undefined;
    if (shared) {
      this.hasRemoteFavorites = true;
      this.favorites = this.savedFavorites = { personal: new Set(), shared };
    }
  }

  public isBusy(): boolean {
    return this.busyCount > 0;
  }

  /** Runs `fn`, reporting progress through isBusy() and the "busychange" event. */
  async #busy<T>(fn: () => Promise<T>): Promise<T> {
    try {
      this.busyCount++;
      this.emitter.emit("busychange");
      return await fn();
    } finally {
      this.busyCount--;
      this.emitter.emit("busychange");
    }
  }

  public setOnline({ online }: SetOnlineProps): void {
    this.isOnline = online;
    this.emitter.emit("onlinechange");
    if (online && this.remoteFavorites) {
      this.remoteFavoritesLoad = this.loadRemoteFavorites(this.remoteFavorites);
    }
  }

  public setError(error: undefined | Error): void {
    this.error = error;
    this.emitter.emit("errorchange");
  }

  public on<E extends EventEmitter.EventNames<LayoutManagerEventTypes>>(
    name: E,
    listener: EventEmitter.EventListener<LayoutManagerEventTypes, E>,
  ): void {
    this.emitter.on(name, listener);
  }

  public off<E extends EventEmitter.EventNames<LayoutManagerEventTypes>>(
    name: E,
    listener: EventEmitter.EventListener<LayoutManagerEventTypes, E>,
  ): void {
    this.emitter.off(name, listener);
  }

  /** Emits a change that happened elsewhere (another tab), synchronously. */
  public emitChange(event: LayoutManagerChangeEvent): void {
    this.emitter.emit("change", event);
  }

  private notifyChangeListeners(event: LayoutManagerChangeEvent) {
    queueMicrotask(() => this.emitter.emit("change", event));
  }

  public async getLayouts(): Promise<readonly Layout[]> {
    return await this.local.runExclusive(async (local) => {
      const layouts = await local.list();
      return layouts.filter((layout) => !layoutAppearsDeleted(layout));
    });
  }

  public async getLayout(id: LayoutID): Promise<Layout | undefined> {
    const existingLocal = await this.local.runExclusive(async (local) => {
      return await local.get(id);
    });
    if (existingLocal) {
      return layoutAppearsDeleted(existingLocal) ? undefined : existingLocal;
    }

    log.debug(`No local layout id:${id}.`);

    // If we are offline, there's nothing else we can do to load the layout
    if (!this.isOnline) {
      log.debug("LayoutManager offline");
      return undefined;
    }

    log.debug(`Attempting to fetch from remote id:${id}`);
    // We couldn't find an existing local layout for our id, so we attempt to load the remote one
    const remoteLayout = await this.remote?.getLayout(id);
    if (!remoteLayout) {
      log.debug(`No remote layout with id:${id}`);
      return undefined;
    }
    return await this.local.runExclusive(async (local) => {
      // Layout sync may have happened while we fetched the remote layout.
      // We see if we have the layout locally and use that before caching the fetched remote layout.
      const localLayout = await local.get(id);
      if (localLayout) {
        log.debug(`Local layout loaded while fetching remote id:${id}`);
        return localLayout;
      }
      log.debug(`Adding layout to cache from getLayout: ${remoteLayout.id}`);
      return await local.put({
        id: remoteLayout.id,
        name: remoteLayout.name,
        externalId: remoteLayout.externalId,
        permission: remoteLayout.permission,
        organizationId: remoteLayout.organizationId,
        ...(remoteLayout.untrusted && { untrusted: true }),
        baseline: { data: remoteLayout.data, savedAt: remoteLayout.savedAt },
        working: undefined,
        syncInfo: { status: "tracked", lastRemoteSavedAt: remoteLayout.savedAt },
      });
    });
  }

  public async saveNewLayout({
    name,
    data: unmigratedData,
    permission,
    from,
    untrusted,
    organizationId,
  }: SaveNewLayout): Promise<Layout> {
    return await this.#busy(async () => {
      const data = migratePanelsState(unmigratedData);
      if (layoutPermissionIsShared(permission)) {
        if (!this.remote) {
          throw new Error("Shared layouts are not supported without remote layout storage");
        }
        if (!this.isOnline) {
          throw new Error("Cannot share a layout while offline");
        }
        const newLayout = await this.remote.saveNewLayout({
          id: randomUUID() as LayoutID,
          name,
          data,
          permission,
          organizationId,
          ...(untrusted === true && { untrusted: true }),
        });
        const localLayoutData = {
          id: newLayout.id,
          name: newLayout.name,
          externalId: newLayout.externalId,
          permission: newLayout.permission,
          organizationId: newLayout.organizationId,
          ...((untrusted === true || newLayout.untrusted) && { untrusted: true as const }),
          baseline: { data: newLayout.data, savedAt: newLayout.savedAt },
          working: undefined,
          syncInfo: { status: "tracked" as const, lastRemoteSavedAt: newLayout.savedAt },
        };

        const result = await this.local.runExclusive(
          async (local) => await local.put(localLayoutData),
        );
        this.notifyChangeListeners({ type: "change", updatedLayout: result });
        return result;
      }

      const newLayout = await this.local.runExclusive(
        async (local) =>
          await local.put({
            id: randomUUID() as LayoutID,
            name,
            from,
            permission,
            ...(untrusted === true && { untrusted: true }),
            baseline: { data, savedAt: new Date().toISOString() as ISO8601Timestamp },
            working: undefined,
            syncInfo: undefined, // The next sync uploads it
          }),
      );
      this.notifyChangeListeners({ type: "change", updatedLayout: newLayout });
      return newLayout;
    });
  }

  /**
   * Reads, changes and writes a layout in one exclusive step, so concurrent edits (a data save and
   * a rename, or a sync finishing after a network call) can't overwrite each other.
   */
  private async modifyLocal(
    id: LayoutID,
    change: (layout: Layout) => Layout,
    missing: string,
  ): Promise<Layout> {
    return await this.local.runExclusive(async (local) => {
      const layout = await local.get(id);
      if (!layout) {
        throw new Error(missing);
      }
      return await local.put(change(layout));
    });
  }

  public async updateLayout(params: LayoutUpdate): Promise<Layout> {
    this.updates.add(params);
    try {
      return await this.performUpdate(params);
    } finally {
      this.updates.delete(params);
    }
  }

  private async performUpdate({ id, name, data, filledDefaults }: LayoutUpdate): Promise<Layout> {
    return await this.#busy(async () => {
      const now = new Date().toISOString() as ISO8601Timestamp;
      const missing = `Cannot update layout ${id} (${name}) because it does not exist`;

      // If the modifications result in the same layout data, set the working copy to undefined so the
      // layout appears unmodified.
      const newWorking = (layout: Layout, baseline: LayoutData) =>
        data == undefined
          ? layout.working
          : isLayoutEqual(baseline, data, filledDefaults)
            ? undefined
            : { data, savedAt: now, ...(filledDefaults && { filledDefaults }) };

      const localLayout = await this.local.runExclusive(async (local) => await local.get(id));
      if (!localLayout) {
        throw new Error(missing);
      }

      // Renames of shared layouts go directly to the server
      if (name != undefined && layoutIsShared(localLayout)) {
        if (!this.remote) {
          throw new Error("Shared layouts are not supported without remote layout storage");
        }
        if (!this.isOnline) {
          throw new Error("Cannot update a shared layout while offline");
        }
        if (!localLayout.externalId) {
          throw new Error("Local layout does not have externalId");
        }

        const { layout: updatedBaseline, isConflict } = await updateOrFetchLayout(this.remote, {
          id,
          externalId: localLayout.externalId,
          name,
          ...(localLayout.untrusted && { untrusted: true }),
          savedAt: now,
        });
        // Re-read: the layout may have been edited while the server call ran.
        const result = await this.modifyLocal(
          id,
          (current) => ({
            ...current,
            ...(updatedBaseline.untrusted && { untrusted: true }),
            name: updatedBaseline.name,
            baseline: { data: updatedBaseline.data, savedAt: updatedBaseline.savedAt },
            working: newWorking(current, updatedBaseline.data),
            syncInfo: { status: "tracked", lastRemoteSavedAt: updatedBaseline.savedAt },
          }),
          missing,
        );
        this.notifyChangeListeners({ type: "change", updatedLayout: result });
        if (isConflict && result.name !== name) {
          throw new Error("Someone else changed this layout in the meantime. Try again.");
        }
        return result;
      }

      const result = await this.modifyLocal(
        id,
        (current) => {
          // Renames of shared layouts were handled above.
          const isRename = name != undefined && name !== current.name;
          return {
            ...current,
            name: name ?? current.name,
            working: newWorking(current, current.baseline.data),

            // If the name is being changed, we will need to upload to the server with a new savedAt
            baseline: isRename ? { ...current.baseline, savedAt: now } : current.baseline,
            syncInfo: isRename ? savedSyncInfo(current) : current.syncInfo,
          };
        },
        missing,
      );
      this.notifyChangeListeners({ type: "change", updatedLayout: result });
      return result;
    });
  }

  public async deleteLayout({ id }: { id: LayoutID }): Promise<void> {
    await this.#busy(async () => {
      const localLayout = await this.local.runExclusive(async (local) => await local.get(id));
      if (!localLayout) {
        throw new Error(`Cannot delete layout ${id} because it does not exist`);
      }

      if (layoutIsShared(localLayout)) {
        if (!this.remote) {
          throw new Error("Shared layouts are not supported without remote layout storage");
        }
        if (!localLayout.externalId) {
          throw new Error("Local layout does not have externalId");
        }
        if (localLayout.syncInfo?.status !== "remotely-deleted") {
          if (!this.isOnline) {
            throw new Error("Cannot delete a shared layout while offline");
          }
          await this.remote.deleteLayout(localLayout.externalId);
        }
      }
      await this.local.runExclusive(async (local) => {
        const current = await local.get(id);
        if (!current) {
          return;
        }
        if (this.remote && !layoutIsShared(current)) {
          await local.put({
            ...current,
            working: {
              data: current.working?.data ?? current.baseline.data,
              savedAt: new Date().toISOString() as ISO8601Timestamp,
            },
            syncInfo: {
              status: "locally-deleted",
              lastRemoteSavedAt: current.syncInfo?.lastRemoteSavedAt,
            },
          });
        } else {
          await local.delete(id);
        }
      });
      this.notifyChangeListeners({ type: "delete", layoutId: id });
    });
  }

  public async overwriteLayout({ id }: { id: LayoutID }): Promise<Layout> {
    return await this.#busy(async () => {
      const missing = `Cannot overwrite layout ${id} because it does not exist`;
      const localLayout = await this.local.runExclusive(async (local) => await local.get(id));
      if (!localLayout) {
        throw new Error(missing);
      }
      const now = new Date().toISOString() as ISO8601Timestamp;
      if (layoutIsShared(localLayout)) {
        if (!this.remote) {
          throw new Error("Shared layouts are not supported without remote layout storage");
        }
        if (!this.isOnline) {
          throw new Error("Cannot save a shared layout while offline");
        }
        if (!localLayout.externalId) {
          throw new Error("Local layout does not have externalId");
        }
        const uploaded = localLayout.working?.data ?? localLayout.baseline.data;
        const { layout: updatedBaseline, isConflict } = await updateOrFetchLayout(this.remote, {
          id,
          externalId: localLayout.externalId,
          data: uploaded,
          ...(localLayout.untrusted && { untrusted: true }),
          savedAt: now,
        });
        // Only what the server has now is saved: after a conflict, that is someone else's version.
        const saved = isConflict ? updatedBaseline.data : uploaded;
        // Re-read: an edit made while the server call ran stays as the working copy.
        const result = await this.modifyLocal(
          id,
          (current) => ({
            ...current,
            ...(updatedBaseline.untrusted && { untrusted: true }),
            baseline: { data: updatedBaseline.data, savedAt: updatedBaseline.savedAt },
            working:
              current.working == undefined || isLayoutEqual(saved, current.working.data)
                ? undefined
                : current.working,
            syncInfo: { status: "tracked", lastRemoteSavedAt: updatedBaseline.savedAt },
          }),
          missing,
        );
        this.notifyChangeListeners({ type: "change", updatedLayout: result });
        if (isConflict && result.working != undefined) {
          throw new Error(
            "Someone else changed this layout in the meantime. Your changes are still here, but not saved. Save again to replace the other version.",
          );
        }
        return result;
      }
      const result = await this.modifyLocal(
        id,
        (current) => ({
          ...current,
          baseline: { data: current.working?.data ?? current.baseline.data, savedAt: now },
          working: undefined,
          syncInfo: savedSyncInfo(current),
        }),
        missing,
      );
      this.notifyChangeListeners({ type: "change", updatedLayout: result });
      return result;
    });
  }

  public async restoreVersion({
    id,
    data,
    untrusted,
  }: {
    id: LayoutID;
    data: LayoutData;
    untrusted?: boolean;
  }): Promise<Layout> {
    return await this.#busy(async () => {
      const missing = `Cannot restore a version of layout ${id} because it does not exist`;
      const savedAt = new Date().toISOString() as ISO8601Timestamp;
      const trust = untrusted === true && { untrusted };
      this.emitter.emit("saveedits");
      const layout = await this.modifyLocal(
        id,
        (current) => {
          const isEdited = [...this.updates].some((update) => update.id === id);
          if (current.working != undefined || isEdited) {
            throw new Error("Save or revert your changes to this layout first");
          }
          // Shared layouts change here only once the server took the version.
          return layoutIsShared(current)
            ? current
            : {
                ...current,
                ...trust,
                baseline: { data, savedAt },
                syncInfo: savedSyncInfo(current),
              };
        },
        missing,
      );
      const updatedLayout = layoutIsShared(layout)
        ? await this.restoreSharedVersion(layout, { data, savedAt, ...trust })
        : layout;
      // Shows the restored version if the layout is open.
      this.notifyChangeListeners({ type: "revert", updatedLayout });
      return updatedLayout;
    });
  }

  private async restoreSharedVersion(
    { id, externalId, untrusted }: Layout,
    version: { data: LayoutData; savedAt: ISO8601Timestamp; untrusted?: true },
  ): Promise<Layout> {
    if (!this.remote || !this.isOnline || !externalId) {
      throw new Error("Cannot restore a version of a shared layout while offline");
    }
    const response = await this.remote.updateLayout({
      id,
      externalId,
      ...(untrusted && { untrusted }),
      ...version,
    });
    if (response.status === "conflict") {
      throw new Error("Someone else changed this layout in the meantime. Try again.");
    }
    const { newLayout } = response;
    return await this.modifyLocal(
      id,
      // An edit made while the server call ran stays as the working copy.
      (current) => ({
        ...current,
        ...(newLayout.untrusted && { untrusted: true }),
        baseline: { data: newLayout.data, savedAt: newLayout.savedAt },
        syncInfo: { status: "tracked", lastRemoteSavedAt: newLayout.savedAt },
      }),
      `Layout ${id} was restored on the server, but it does not exist here anymore`,
    );
  }

  public async revertLayout({ id }: { id: LayoutID }): Promise<Layout> {
    return await this.#busy(async () => {
      const result = await this.local.runExclusive(async (local) => {
        const layout = await local.get(id);
        if (!layout) {
          throw new Error(`Cannot revert layout id ${id} because it does not exist`);
        }
        return await local.put({
          ...layout,
          working: undefined,
        });
      });
      this.notifyChangeListeners({ type: "revert", updatedLayout: result });
      return result;
    });
  }

  public async makePersonalCopy({ id, name }: { id: LayoutID; name: string }): Promise<Layout> {
    return await this.#busy(async () => {
      const now = new Date().toISOString() as ISO8601Timestamp;
      const result = await this.local.runExclusive(async (local) => {
        const layout = await local.get(id);
        if (!layout) {
          throw new Error(
            `Cannot make a personal copy of layout id ${id} because it does not exist`,
          );
        }
        const newLayout = await local.put({
          id: randomUUID() as LayoutID,
          name,
          permission: "CREATOR_WRITE",
          ...(layout.untrusted && { untrusted: true }),
          baseline: { data: layout.working?.data ?? layout.baseline.data, savedAt: now },
          working: undefined,
          syncInfo: { status: "new", lastRemoteSavedAt: now },
        });
        await local.put({ ...layout, working: undefined });
        return newLayout;
      });
      this.notifyChangeListeners({ type: "change", updatedLayout: undefined });
      return result;
    });
  }

  public async loadFavorites(): Promise<LayoutFavorites> {
    await Promise.all([
      this.loadPersonalFavorites(),
      this.hasRemoteFavorites ? undefined : this.remoteFavoritesLoad,
    ]);
    return this.favorites;
  }

  public canFavorite(layout: Layout): boolean {
    return layoutIsShared(layout)
      ? this.remoteFavorites != undefined && layout.externalId != undefined
      : this.userProfile != undefined;
  }

  public async setFavorite(layout: Layout, params: { favorite: boolean }): Promise<void> {
    const { userProfile, remoteFavorites } = this;
    if (!layoutIsShared(layout) && userProfile) {
      await this.setPersonalFavorite(userProfile, layout.id, params);
    } else if (layoutIsShared(layout) && remoteFavorites && layout.externalId != undefined) {
      await this.setRemoteFavorite(remoteFavorites, layout.externalId, params);
    } else {
      throw new Error(`Layout "${layout.name}" cannot be marked as favorite`);
    }
  }

  private updateFavorites(update: Partial<LayoutFavorites>): void {
    const next = { ...this.favorites, ...update };
    if (next.personal === this.favorites.personal && next.shared === this.favorites.shared) {
      return;
    }
    this.favorites = next;
    this.emitter.emit("favoriteschange");
  }

  private async loadPersonalFavorites(): Promise<void> {
    const userProfile = this.userProfile;
    if (!userProfile) {
      return;
    }
    this.personalFavoritesLoad ??= userProfile
      .getUserProfile()
      .then(({ favoriteLayoutIds = [] }) => {
        const personal = new Set(favoriteLayoutIds);
        this.savedFavorites = { ...this.savedFavorites, personal };
        this.updateFavorites({ personal });
      })
      .catch((error: unknown) => {
        log.error("Failed to load personal favorite layouts", error);
      });
    await this.personalFavoritesLoad;
  }

  private async loadRemoteFavorites(remote: IRemoteLayoutFavoritesStorage): Promise<void> {
    const generation = ++this.remoteFavoritesRequestedGeneration;
    const savedWhileLoading = new Map<string, boolean>();
    this.remoteFavoriteLoads.add(savedWhileLoading);
    try {
      const ids = await remote.getFavoriteLayoutIds();
      if (generation < this.remoteFavoritesAppliedGeneration) {
        return;
      }
      this.remoteFavoritesAppliedGeneration = generation;
      let saved: ReadonlySet<string> = new Set(ids);
      for (const [externalId, favorite] of savedWhileLoading) {
        saved = updateIds(saved, externalId, { included: favorite });
      }
      this.savedFavorites = { ...this.savedFavorites, shared: saved };
      this.hasRemoteFavorites = true;
      this.#storeSharedFavorites();
      // A layout with a pending write keeps its unsaved state; the write settles it.
      let shared = saved;
      for (const externalId of this.favoriteWrites.shared.keys()) {
        shared = updateIds(shared, externalId, {
          included: this.favorites.shared.has(externalId),
        });
      }
      this.updateFavorites({ shared });
    } catch (error) {
      log.error("Failed to load remote favorite layouts", error);
    } finally {
      this.remoteFavoriteLoads.delete(savedWhileLoading);
    }
  }

  #storeSharedFavorites(): void {
    if (this.remote) {
      writeStoredFavorites(this.remote.workspace, this.savedFavorites.shared);
    }
  }

  private async setPersonalFavorite(
    userProfile: UserProfileStorage,
    id: LayoutID,
    { favorite }: { favorite: boolean },
  ): Promise<void> {
    await this.loadPersonalFavorites();
    await this.saveFavorite("personal", id, { favorite }, async () => {
      await userProfile.setUserProfile((profile) => ({
        ...profile,
        favoriteLayoutIds: [
          ...updateIds(new Set(profile.favoriteLayoutIds ?? []), id, { included: favorite }),
        ] as LayoutID[],
      }));
    });
  }

  private async setRemoteFavorite(
    remote: IRemoteLayoutFavoritesStorage,
    externalId: string,
    { favorite }: { favorite: boolean },
  ): Promise<void> {
    await this.saveFavorite("shared", externalId, { favorite }, async () => {
      if (favorite) {
        await remote.addFavoriteLayout(externalId);
      } else {
        await remote.removeFavoriteLayout(externalId);
      }
      for (const savedWhileLoading of this.remoteFavoriteLoads) {
        savedWhileLoading.set(externalId, favorite);
      }
    });
  }

  /**
   * Apply a favorite change immediately, then save it after the previous write of the same layout.
   * If it cannot be saved and no newer write of the layout is pending, the layout is rolled back to
   * its saved state.
   */
  private async saveFavorite(
    kind: FavoriteKind,
    id: string,
    { favorite }: { favorite: boolean },
    save: () => Promise<void>,
  ): Promise<void> {
    this.updateFavorites({ [kind]: updateIds(this.favorites[kind], id, { included: favorite }) });

    const writes = this.favoriteWrites[kind];
    const write = (writes.get(id) ?? Promise.resolve()).then(async () => {
      await save();
      this.savedFavorites = {
        ...this.savedFavorites,
        [kind]: updateIds(this.savedFavorites[kind], id, { included: favorite }),
      };
      if (kind === "shared" && this.hasRemoteFavorites) {
        this.#storeSharedFavorites();
      }
    });
    // The next write of this layout runs after this one, whether it succeeds or fails.
    const settled = write.catch(() => {});
    writes.set(id, settled);
    try {
      await write;
    } catch (error) {
      // Otherwise a newer write of this layout is pending and will settle its state.
      if (writes.get(id) === settled) {
        this.updateFavorites({
          [kind]: updateIds(this.favorites[kind], id, {
            included: this.savedFavorites[kind].has(id),
          }),
        });
      }
      throw error;
    } finally {
      if (writes.get(id) === settled) {
        writes.delete(id);
      }
    }
  }

  /**
   * Attempt to synchronize the local cache with remote storage. At minimum this incurs a fetch of
   * the cached and remote layout lists; it may also involve modifications to the cache, remote
   * storage, or both.
   */
  public async syncWithRemote(abortSignal: AbortSignal): Promise<void> {
    await this.#busy(async () => {
      if (this.currentSync) {
        log.debug("Layout sync is already in progress");
        await this.currentSync;
        return;
      }
      const start = performance.now();
      try {
        log.debug("Starting layout sync");
        this.currentSync = this.syncWithRemoteImpl(abortSignal);
        await this.currentSync;
        this.notifyChangeListeners({ type: "change", updatedLayout: undefined });
        if (this.error) {
          this.setError(undefined);
        }
      } catch (error) {
        // What was synced before the error still shows.
        this.notifyChangeListeners({ type: "change", updatedLayout: undefined });
        this.setError(toError(error));
        throw error;
      } finally {
        this.currentSync = undefined;
        log.debug(`Completed sync in ${((performance.now() - start) / 1000).toFixed(2)}s`);
      }
    });
  }

  private async syncWithRemoteImpl(abortSignal: AbortSignal): Promise<void> {
    const { remote } = this;
    if (!remote || !this.isOnline) {
      return;
    }
    const localLayouts = await this.local.runExclusive(async (local) => await local.list());
    // Separately, so shared layouts sync while the personal space can't be read and vice versa.
    const results = await Promise.allSettled([
      this.syncSharedLayouts(remote, localLayouts.filter(layoutIsShared), abortSignal),
      this.syncPersonalLayouts(
        remote,
        localLayouts.filter((layout) => !layoutIsShared(layout)),
        abortSignal,
      ),
    ]);
    throwErrors(
      results.flatMap((result) => (result.status === "rejected" ? [toError(result.reason)] : [])),
    );
  }

  private async syncSharedLayouts(
    remote: IRemoteLayoutStorage,
    localLayouts: readonly Layout[],
    abortSignal: AbortSignal,
  ): Promise<void> {
    const remoteLayouts = await remote.getLayouts();
    const missing = missingLayouts(localLayouts, remoteLayouts);
    // For each organization, so one that can't tell what was deleted there doesn't hold up the others.
    const lookups = await Promise.allSettled(
      [...Map.groupBy(missing, (layout) => layout.organizationId).values()].map(
        async (layouts) => await findRemoved(remote, layouts),
      ),
    );
    const removed = new Set(
      lookups.flatMap((lookup) => (lookup.status === "fulfilled" ? [...lookup.value] : [])),
    );
    if (abortSignal.aborted) {
      return;
    }
    // A shared layout the server lost stays here as it is: any member could upload it again. So does
    // one that may or may not have been deleted.
    const kept = new Set(missing.filter(({ id }) => !removed.has(id)));
    const [localOps, remoteOps] = _.partition(
      computeLayoutSyncOperations(
        localLayouts.filter((layout) => !kept.has(layout)),
        remoteLayouts,
      ),
      (op): op is typeof op & { local: true } => op.local,
    );
    await Promise.all([
      this.performLocalSyncOperations(localOps, abortSignal),
      this.performRemoteSyncOperations(remoteOps, abortSignal),
    ]);
    throwErrors(
      lookups.flatMap((lookup) => (lookup.status === "rejected" ? [toError(lookup.reason)] : [])),
    );
  }

  private async syncPersonalLayouts(
    remote: IRemoteLayoutStorage,
    localLayouts: readonly Layout[],
    abortSignal: AbortSignal,
  ): Promise<void> {
    const { personalLayouts } = remote;
    const remoteLayouts =
      personalLayouts != undefined ? await remote.getPersonalLayouts?.() : undefined;
    if (personalLayouts != undefined && remoteLayouts) {
      const removed = await findRemoved(
        remote,
        missingLayouts(localLayouts, remoteLayouts).filter(
          ({ syncInfo }) => syncInfo?.status === "tracked",
        ),
      );
      if (abortSignal.aborted) {
        return;
      }
      const operations = planPersonalSync(localLayouts, remoteLayouts, personalLayouts, removed);
      await this.performPersonalSync(remote, operations, abortSignal);
      return;
    }
    // Without a personal space there is nothing to compare with: only drop what was deleted and
    // never uploaded.
    const neverUploaded = localLayouts.filter(
      ({ syncInfo }) =>
        syncInfo?.status === "locally-deleted" && syncInfo.lastRemoteSavedAt == undefined,
    );
    const operations = neverUploaded.map((local) => ({ type: "delete-local", local }) as const);
    await this.performPersonalSync(remote, operations, abortSignal);
  }

  /** Runs every operation, so one layout the server refuses doesn't hold up the others. */
  private async performPersonalSync(
    remote: IRemoteLayoutStorage,
    operations: readonly PersonalSyncOperation[],
    abortSignal: AbortSignal,
  ): Promise<void> {
    const errors: Error[] = [];
    for (const operation of operations) {
      if (abortSignal.aborted) {
        return;
      }
      try {
        await this.performPersonalSyncOperation(remote, operation);
      } catch (cause) {
        const name = operation.local?.name ?? "";
        errors.push(
          new Error(`Layout "${name}" was not synced: ${toError(cause).message}`, { cause }),
        );
      }
    }
    throwErrors(errors);
  }

  /**
   * Runs `change`, which replaces or deletes the stored layout `planned`, unless the user edits the
   * layout before or while it runs. The edit is stored after that, on the layout as it was, and the
   * next sync plans again. Call this while holding `local`. Returns whether the layout was changed.
   */
  private async changeUnlessEdited(
    local: NamespacedLayoutStorage,
    planned: Layout,
    change: () => Promise<unknown>,
  ): Promise<boolean> {
    const isEdited = () => {
      this.emitter.emit("saveedits");
      return [...this.updates].some((update) => update.id === planned.id);
    };
    if (isEdited()) {
      return false;
    }
    await change();
    if (isEdited()) {
      await local.put(planned);
      return false;
    }
    return true;
  }

  private async performPersonalSyncOperation(
    remote: IRemoteLayoutStorage,
    operation: PersonalSyncOperation,
  ): Promise<void> {
    const { type, local: planned } = operation;
    log.debug(`Personal layout sync: ${type} ${planned?.id ?? ""}`);
    switch (type) {
      case "pull":
        await this.pullPersonalLayout(operation.remote, planned);
        break;
      case "replace": {
        await this.pullPersonalLayout(operation.remote, undefined);
        const isDeleted = await this.changeIfUnchanged(operation.local, async (local) => {
          // The replacement may have been changed or deleted here since the sync was planned.
          const replacement = await local.get(operation.remote.id);
          return (
            replacement?.syncInfo?.status === "tracked" &&
            (await this.changeUnlessEdited(local, operation.local, async () => {
              await local.delete(operation.local.id);
            }))
          );
        });
        if (isDeleted) {
          this.notifyChangeListeners({
            type: "delete",
            layoutId: operation.local.id,
            replacedBy: operation.remote.id,
          });
        }
        break;
      }
      case "delete-local": {
        const isDeleted = await this.deleteIfUnchanged(operation.local);
        if (isDeleted && operation.local.syncInfo?.status !== "locally-deleted") {
          this.notifyChangeListeners({ type: "delete", layoutId: operation.local.id });
        }
        break;
      }
      case "delete-remote":
        await remote.deleteLayout(operation.local.id, {
          ifSavedAt: operation.local.syncInfo?.lastRemoteSavedAt,
        });
        await this.deleteIfUnchanged(operation.local);
        break;
      case "create": {
        const { local: layout, name } = operation;
        const saved = await remote.saveNewLayout({
          id: layout.id,
          name,
          data: layout.baseline.data,
          permission: layout.permission,
          ...(layout.untrusted && { untrusted: true }),
        });
        await this.recordPersonalUpload(layout, saved);
        break;
      }
      case "push":
        await this.pushPersonalLayout(
          remote,
          operation.local,
          operation.local.syncInfo?.lastRemoteSavedAt,
        );
        break;
      case "keep-both": {
        // An earlier sync may have failed after it made the copy.
        const copyId = await conflictCopyId(operation.remote);
        const copy =
          (await remote.getLayout(copyId)) ??
          (await remote.saveNewLayout({
            id: copyId,
            name: operation.copyName,
            data: operation.remote.data,
            permission: "CREATOR_WRITE",
            ...(operation.remote.untrusted && { untrusted: true }),
          }));
        await this.pullPersonalLayout(copy, undefined);
        await this.pushPersonalLayout(remote, operation.local, operation.remote.savedAt);
        break;
      }
    }
  }

  private async deleteIfUnchanged(planned: Layout): Promise<boolean> {
    return await this.local.runExclusive(
      async (local) => await this.deleteUnlessChanged(local, planned),
    );
  }

  /** Call this while holding `local`. Returns whether the layout was deleted. */
  private async deleteUnlessChanged(
    local: NamespacedLayoutStorage,
    planned: Layout,
  ): Promise<boolean> {
    return (
      isUnchanged(planned, await local.get(planned.id)) &&
      (await this.changeUnlessEdited(local, planned, async () => {
        await local.delete(planned.id);
      }))
    );
  }

  /**
   * Runs `change` unless the layout was saved, renamed, edited or deleted since the sync was
   * planned; then the next sync plans again. Returns whether the layout was changed.
   */
  private async changeIfUnchanged(
    planned: Layout,
    change: (local: NamespacedLayoutStorage) => Promise<boolean>,
  ): Promise<boolean> {
    return await this.local.runExclusive(async (local) => {
      return isUnchanged(planned, await local.get(planned.id)) && (await change(local));
    });
  }

  /** Stores the server's version, over `planned` if there is a local copy. Unsaved edits stay. */
  private async pullPersonalLayout(
    remoteLayout: RemoteLayout,
    planned: Layout | undefined,
  ): Promise<void> {
    const pulled = (working: Layout["working"]): Layout => ({
      id: remoteLayout.id,
      externalId: remoteLayout.externalId,
      name: remoteLayout.name,
      permission: remoteLayout.permission,
      ...((remoteLayout.untrusted ?? planned?.untrusted) && { untrusted: true }),
      baseline: { data: remoteLayout.data, savedAt: remoteLayout.savedAt },
      working,
      syncInfo: { status: "tracked", lastRemoteSavedAt: remoteLayout.savedAt },
    });
    if (!planned) {
      await this.local.runExclusive(async (local) => {
        if (!(await local.get(remoteLayout.id))) {
          await local.put(pulled(undefined));
        }
      });
      return;
    }
    // A deleted layout comes back as the other device saved it, without the edits it had here.
    const working = planned.syncInfo?.status === "locally-deleted" ? undefined : planned.working;
    const updatedLayout = pulled(working);
    const isPulled = await this.changeIfUnchanged(planned, async (local) => {
      return await this.changeUnlessEdited(local, planned, async () => {
        await local.put(updatedLayout);
      });
    });
    if (
      isPulled &&
      working == undefined &&
      (planned.name !== remoteLayout.name || !_.isEqual(planned.baseline.data, remoteLayout.data))
    ) {
      // Shows the new version if the layout is open.
      this.notifyChangeListeners({ type: "revert", updatedLayout });
    }
  }

  /** Uploads a saved layout. If the server has another version than `ifSavedAt`, the next sync decides. */
  private async pushPersonalLayout(
    remote: IRemoteLayoutStorage,
    layout: Layout,
    ifSavedAt: ISO8601Timestamp | undefined,
  ): Promise<void> {
    const response = await remote.updateLayout({
      id: layout.id,
      externalId: layout.id,
      name: layout.name,
      data: layout.baseline.data,
      ...(layout.untrusted && { untrusted: true }),
      savedAt: layout.baseline.savedAt ?? (new Date().toISOString() as ISO8601Timestamp),
      ifSavedAt,
    });
    if (response.status === "success") {
      await this.recordPersonalUpload(layout, response.newLayout);
    }
  }

  private async recordPersonalUpload(uploaded: Layout, saved: RemoteLayout): Promise<void> {
    await this.local.runExclusive(async (local) => {
      await recordUpload(local, uploaded, saved);
    });
    if (saved.name !== uploaded.name) {
      const updatedLayout = await this.getLayout(uploaded.id);
      this.notifyChangeListeners({ type: "change", updatedLayout });
    }
  }

  private async performLocalSyncOperations(
    operations: readonly (SyncOperation & { local: true })[],
    abortSignal: AbortSignal,
  ): Promise<void> {
    await this.local.runExclusive(async (local) => {
      for (const operation of operations) {
        if (abortSignal.aborted) {
          return;
        }
        switch (operation.type) {
          case "mark-deleted": {
            // Re-read: the operation's copy predates the remote fetch and misses later edits.
            const current = await local.get(operation.localLayout.id);
            if (!current) {
              break;
            }
            log.debug(`Marking layout as remotely deleted: ${current.id}`);
            await local.put({
              ...current,
              syncInfo: { status: "remotely-deleted", lastRemoteSavedAt: undefined },
            });
            break;
          }

          case "delete-local":
            log.debug(
              `Deleting local layout ${operation.localLayout.id}, whose sync status was ${operation.localLayout.syncInfo?.status}`,
            );
            // If it was edited since the sync was planned, the next one marks it as deleted instead.
            if (await this.deleteUnlessChanged(local, operation.localLayout)) {
              this.notifyChangeListeners({ type: "delete", layoutId: operation.localLayout.id });
            }
            break;

          case "add-to-cache": {
            const { remoteLayout } = operation;
            if (await local.get(remoteLayout.id)) {
              // Shared or opened since the sync was planned, and maybe edited already.
              break;
            }
            log.debug(`Adding layout to cache: ${remoteLayout.id}`);
            await local.put({
              id: remoteLayout.id,
              name: remoteLayout.name,
              externalId: remoteLayout.externalId,
              permission: remoteLayout.permission,
              organizationId: remoteLayout.organizationId,
              ...(remoteLayout.untrusted && { untrusted: true }),
              baseline: { data: remoteLayout.data, savedAt: remoteLayout.savedAt },
              working: undefined,
              syncInfo: layoutPermissionIsShared(remoteLayout.permission)
                ? { status: "tracked", lastRemoteSavedAt: remoteLayout.savedAt }
                : undefined,
            });
            break;
          }

          case "update-baseline": {
            const { remoteLayout } = operation;
            const localLayout = await local.get(operation.localLayout.id);
            const plannedSync = operation.localLayout.syncInfo;
            if (
              !localLayout ||
              // Saved since the sync was planned, so newer than what the sync has.
              localLayout.syncInfo?.lastRemoteSavedAt !== plannedSync.lastRemoteSavedAt
            ) {
              break;
            }
            log.debug(`Updating baseline for ${localLayout.id}`);
            await local.put({
              id: remoteLayout.id,
              externalId: remoteLayout.externalId,
              name: remoteLayout.name,
              permission: remoteLayout.permission,
              organizationId: remoteLayout.organizationId,
              ...((remoteLayout.untrusted ?? localLayout.untrusted) && { untrusted: true }),
              baseline: { data: remoteLayout.data, savedAt: remoteLayout.savedAt },
              working: localLayout.working,
              syncInfo: {
                status:
                  localLayout.syncInfo == undefined ||
                  localLayout.syncInfo.status === "remotely-deleted"
                    ? "tracked"
                    : localLayout.syncInfo.status,
                lastRemoteSavedAt: remoteLayout.savedAt,
              },
            });
            break;
          }
        }
      }
    });
  }

  private async performRemoteSyncOperations(
    operations: readonly (SyncOperation & { local: false })[],
    abortSignal: AbortSignal,
  ): Promise<void> {
    const remote = this.remote;
    if (!remote) {
      return;
    }

    // Any necessary local cleanups are performed all at once after the server operations, so the
    // server ops can be done without blocking other local sync operations.
    type CleanupFunction = (local: NamespacedLayoutStorage) => Promise<void>;

    const cleanups = await Promise.all(
      operations.map(async (operation): Promise<CleanupFunction> => {
        switch (operation.type) {
          case "delete-remote": {
            const { localLayout } = operation;
            log.debug(`Deleting remote layout ${localLayout.id}`);
            let layoutExistedOnRemote = false;
            if (localLayout.externalId) {
              layoutExistedOnRemote = await remote.deleteLayout(localLayout.externalId);
            }
            if (!layoutExistedOnRemote) {
              log.warn(`Deleting layout ${localLayout.id} which was not present in remote storage`);
            }
            return async (local) => {
              if (abortSignal.aborted) {
                return;
              }
              await local.delete(localLayout.id);
            };
          }

          case "upload-new": {
            const { localLayout } = operation;
            log.debug(`Uploading new layout ${localLayout.id}`);
            const newBaseline = await remote.saveNewLayout({
              id: localLayout.id,
              name: localLayout.name,
              data: localLayout.baseline.data,
              permission: localLayout.permission,
              ...(localLayout.untrusted && { untrusted: true }),
            });
            return async (local) => {
              // Don't check abortSignal; we need the cache to be updated to show the layout is tracked
              await recordUpload(local, localLayout, newBaseline);
            };
          }

          case "upload-updated": {
            const { localLayout } = operation;
            log.debug(`Uploading updated layout ${localLayout.id}`);
            if (!localLayout.externalId) {
              throw new Error(
                `Cannot update layout ${localLayout.id} (${localLayout.name}) because it has no externalId`,
              );
            }
            const { layout: newBaseline } = await updateOrFetchLayout(remote, {
              id: localLayout.id,
              externalId: localLayout.externalId,
              name: localLayout.name,
              data: localLayout.baseline.data,
              ...(localLayout.untrusted && { untrusted: true }),
              savedAt:
                localLayout.baseline.savedAt ?? (new Date().toISOString() as ISO8601Timestamp),
            });
            return async (local) => {
              // Don't check abortSignal; we need the cache to be updated to show the layout is tracked
              await recordUpload(local, localLayout, newBaseline);
            };
          }
        }
      }),
    );

    await this.local.runExclusive(async (local) => {
      await Promise.all(
        cleanups.map(async (cleanup) => {
          await cleanup(local);
        }),
      );
    });
  }
}

/** Whether a layout is still as it was when the sync was planned. */
function isUnchanged(planned: Layout, current: Layout | undefined): boolean {
  return (
    current != undefined &&
    current.name === planned.name &&
    current.baseline.savedAt === planned.baseline.savedAt &&
    current.working?.savedAt === planned.working?.savedAt &&
    current.syncInfo?.status === planned.syncInfo?.status
  );
}

function throwErrors(errors: readonly Error[]): void {
  if (errors.length > 0) {
    throw errors.length === 1 ? errors[0]! : new AggregateError(errors, errors[0]!.message);
  }
}

function missingLayouts(
  localLayouts: readonly Layout[],
  remoteLayouts: readonly RemoteLayout[],
): Layout[] {
  const remoteIds = new Set<string>(remoteLayouts.map(({ id }) => id));
  return localLayouts.filter(({ id }) => !remoteIds.has(id));
}

async function findRemoved(
  remote: IRemoteLayoutStorage,
  missing: readonly Layout[],
): Promise<ReadonlySet<LayoutID>> {
  return missing.length > 0 && remote.findRemoved
    ? await remote.findRemoved(missing)
    : new Set(missing.map(({ id }) => id));
}

/** The id for a copy of this version of a layout: always the same one, so it is copied only once. */
async function conflictCopyId({ id, savedAt }: RemoteLayout): Promise<LayoutID> {
  const source = new TextEncoder().encode(`${id} ${savedAt ?? ""}`);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", source)).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80; // version 8: custom
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant
  return bytes.toHex().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") as LayoutID;
}

/** Sync info of a personal layout after it was saved or renamed: the next sync uploads it. */
function savedSyncInfo({ syncInfo }: Layout): Layout["syncInfo"] {
  return syncInfo?.status === "tracked" || syncInfo?.status === "updated"
    ? { status: "updated", lastRemoteSavedAt: syncInfo.lastRemoteSavedAt }
    : undefined;
}

/**
 * Records a finished upload of `uploaded` on the layout as it is now. Only the name, baseline and
 * sync info change, so edits made during the upload (the working copy) survive. A baseline or
 * name that changed during the upload stays "updated" so the next sync uploads it.
 */
async function recordUpload(
  local: NamespacedLayoutStorage,
  uploaded: Layout,
  saved: Pick<RemoteLayout, "externalId" | "name" | "savedAt" | "untrusted">,
): Promise<void> {
  const current = await local.get(uploaded.id);
  if (!current) {
    return;
  }
  const unchanged =
    current.name === uploaded.name &&
    current.baseline.savedAt === uploaded.baseline.savedAt &&
    current.syncInfo?.status === uploaded.syncInfo?.status;
  await local.put({
    ...current,
    externalId: saved.externalId,
    ...(saved.untrusted && { untrusted: true }),
    ...(unchanged
      ? {
          name: saved.name,
          baseline: { ...current.baseline, savedAt: saved.savedAt },
          syncInfo: { status: "tracked", lastRemoteSavedAt: saved.savedAt },
        }
      : {
          syncInfo: {
            status: current.syncInfo?.status === "locally-deleted" ? "locally-deleted" : "updated",
            lastRemoteSavedAt: saved.savedAt,
          },
        }),
  });
}
