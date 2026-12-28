// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as IDB from "idb";
import * as _ from "lodash-es";

import Log from "@digitalis/log";
import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import {
  ILayoutStorage,
  Layout,
  layoutIsShared,
} from "@digitalis/suite-base/services/ILayoutStorage";
import { migrateLayout, migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";

const log = Log.getLogger(__filename);

const DATABASE_NAME = "lichtblick-layouts";
const OBJECT_STORE_NAME = "layouts";

interface LayoutsDB extends IDB.DBSchema {
  layouts: {
    key: [namespace: string, id: LayoutID];
    value: {
      namespace: string;
      layout: Layout;
    };
    indexes: {
      namespace: string;
    };
  };
}

function layoutData(layout: Layout) {
  return layout.working?.data ?? layout.baseline.data;
}

/** Stored layouts can be from different app versions: converted, the same one is equal again. */
function isSameStoredData(a: LayoutData, b: LayoutData): boolean {
  // Compared as stored first, because converting very old panels gives them random ids
  return _.isEqual(a, b) || _.isEqual(migratePanelsState(a), migratePanelsState(b));
}

/**
 * Older app versions that open the same browser storage delete personal layouts marked as uploaded,
 * because they don't find them in any organization. They leave personal layouts without `syncInfo`
 * alone, so for these it is stored under another name. migrateLayout() reads it back.
 */
function toStored(layout: Layout): Layout {
  const { syncInfo } = layout;
  const isUploaded = syncInfo?.status === "tracked" || syncInfo?.status === "updated";
  return isUploaded && !layoutIsShared(layout)
    ? { ...layout, syncInfo: undefined, personalSyncInfo: syncInfo }
    : layout;
}

/**
 * Stores layouts in IndexedDB. All layouts are stored in one object store, with the primary key
 * being the tuple of [namespace, id].
 */
export class IdbLayoutStorage implements ILayoutStorage {
  #db = IDB.openDB<LayoutsDB>(DATABASE_NAME, 1, {
    upgrade(db) {
      const store = db.createObjectStore(OBJECT_STORE_NAME, {
        keyPath: ["namespace", "layout.id"],
      });
      store.createIndex("namespace", "namespace");
    },
  });

  public async list(namespace: string): Promise<readonly Layout[]> {
    const results: Layout[] = [];
    const records = await (await this.#db).getAllFromIndex(
      OBJECT_STORE_NAME,
      "namespace",
      namespace,
    );
    for (const record of records) {
      try {
        results.push(migrateLayout(record.layout));
      } catch (err: unknown) {
        log.error(err);
      }
    }
    return results;
  }

  public async get(namespace: string, id: LayoutID): Promise<Layout | undefined> {
    const record = await (await this.#db).get(OBJECT_STORE_NAME, [namespace, id]);
    return record == undefined ? undefined : migrateLayout(record.layout);
  }

  public async put(namespace: string, layout: Layout): Promise<Layout> {
    await (await this.#db).put(OBJECT_STORE_NAME, { namespace, layout: toStored(layout) });
    return layout;
  }

  public async delete(namespace: string, id: LayoutID): Promise<void> {
    await (await this.#db).delete(OBJECT_STORE_NAME, [namespace, id]);
  }

  public async importLayouts({
    fromNamespace,
    toNamespace,
  }: {
    fromNamespace: string;
    toNamespace: string;
  }): Promise<void> {
    const db = await this.#db;

    try {
      const tx = db.transaction(OBJECT_STORE_NAME, "readwrite");
      const store = tx.objectStore(OBJECT_STORE_NAME);
      const namespaceIndex = store.index("namespace");

      // Read inside the same readwrite transaction so a concurrent writer cannot insert a
      // conflicting layout between the read and write phases. Use getAll (not a cursor) to keep
      // snapshot reads without triggering the cursor auto-commit issue.
      const targetRecords = await namespaceIndex.getAll(toNamespace);
      const existingNames = new Set(targetRecords.map(({ layout }) => layout.name));
      const sourceRecords = await namespaceIndex.getAll(fromNamespace);

      for (const { layout } of sourceRecords) {
        // A same-named layout with identical data is a duplicate (e.g. the auto-created Default)
        // and is dropped. Any other collision is imported under a suffixed name, so deleting the
        // source never loses a layout.
        const data = layoutData(layout);
        const isDuplicate = targetRecords.some(
          (record) =>
            record.layout.name === layout.name && isSameStoredData(layoutData(record.layout), data),
        );
        if (!isDuplicate) {
          let name = layout.name;
          for (let n = 1; existingNames.has(name); n++) {
            name = n === 1 ? `${layout.name} (local)` : `${layout.name} (local ${n})`;
          }
          await store.put({ namespace: toNamespace, layout: { ...layout, name } });
          existingNames.add(name);
        }
        await store.delete([fromNamespace, layout.id]);
      }
      await tx.done;
    } catch (error) {
      log.error(error);
    }
  }

  public async migrateUnnamespacedLayouts(_namespace: string): Promise<void> {
    await this.#migrateFromLocalStorage();

    // At the time IdbLayoutStorage was created, all layouts were already namespaced, so there are
    // no un-namespaced layouts to migrate.
  }

  /**
   * Prior implementation (LocalStorageLayoutStorage) stored layouts in localStorage under a key
   * prefix. This approach was abandoned due to small capacity constraints on localStorage.
   * https://github.com/foxglove/studio/issues/3100
   */
  async #migrateFromLocalStorage() {
    const legacyLocalStorageKeyPrefix = "studio.layouts";
    const keysToMigrate: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${legacyLocalStorageKeyPrefix}.`) === true) {
        keysToMigrate.push(key);
      }
    }

    for (const key of keysToMigrate) {
      const layoutJson = localStorage.getItem(key);
      if (layoutJson == undefined) {
        continue;
      }
      try {
        const layout = migrateLayout(JSON.parse(layoutJson));
        const [_prefix1, _prefix2, namespace, id] = key.split(".");
        if (namespace == undefined || id == undefined || id !== layout.id) {
          log.error(`Failed to migrate ${key} from localStorage`);
          continue;
        }
        // use a separate transaction per item so we can be sure it is safe to delete from localStorage
        await (await this.#db).put("layouts", { namespace, layout });
        localStorage.removeItem(key);
      } catch (err: unknown) {
        log.error(err);
      }
    }
  }
}
