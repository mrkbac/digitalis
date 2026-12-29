/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";

import { IdbLayoutStorage } from "@digitalis/suite-base/IdbLayoutStorage";
import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import {
  ISO8601Timestamp,
  Layout,
  LayoutBaseline,
} from "@digitalis/suite-base/services/ILayoutStorage";
import { LAYOUT_VERSION } from "@digitalis/suite-base/services/migrateLayout/migratePanelsState";

function makeLayout(id: string, name: string): Layout {
  const baseline: LayoutBaseline = {
    data: {
      configById: {},
      globalVariables: {},
      userNodes: {},
      playbackConfig: { speed: 1 },
    },
    savedAt: new Date(10).toISOString() as ISO8601Timestamp,
  };
  return {
    id: id as LayoutID,
    name,
    permission: "CREATOR_WRITE",
    baseline,
    working: undefined,
    syncInfo: undefined,
  };
}

describe("IdbLayoutStorage", () => {
  beforeEach(() => {
    // Reset the shared fake IndexedDB between tests so namespaces don't leak across cases.
    globalThis.indexedDB = new IDBFactory();
  });

  it("hides the sync status of uploaded personal layouts from older app versions", async () => {
    const storage = new IdbLayoutStorage();
    const layout: Layout = {
      ...makeLayout("a", "Mine"),
      syncInfo: { status: "updated", lastRemoteSavedAt: undefined },
    };
    await storage.put("remote-me", layout);

    // Older versions delete personal layouts whose syncInfo no organization knows.
    const db = await openDB("lichtblick-layouts");
    const [record] = await db.getAll("layouts");
    db.close();
    expect(record.layout.syncInfo).toBeUndefined();
    expect((await storage.get("remote-me", layout.id))?.syncInfo).toEqual(layout.syncInfo);
    expect((await storage.list("remote-me"))[0]?.syncInfo).toEqual(layout.syncInfo);
  });

  describe("importLayouts", () => {
    it("moves layouts whose names are absent in the target namespace", async () => {
      // Given a "Default" layout in the local namespace and an empty target namespace
      const storage = new IdbLayoutStorage();
      await storage.put("local", makeLayout("local-default", "Default"));

      // When importing local layouts into the remote namespace
      await storage.importLayouts({
        fromNamespace: "local",
        toNamespace: "remote-default-layouts",
      });

      // Then the layout is moved and the source namespace is emptied
      const target = await storage.list("remote-default-layouts");
      const source = await storage.list("local");
      expect(target.map((l) => l.name)).toEqual(["Default"]);
      expect(source).toHaveLength(0);
    });

    it("does not duplicate a layout whose name already exists in the target namespace", async () => {
      // Given a "Default" in both the local and the remote namespace (the workspace-removed repro)
      const storage = new IdbLayoutStorage();
      await storage.put("local", makeLayout("local-default", "Default"));
      await storage.put("remote-default-layouts", makeLayout("remote-default", "Default"));

      // When importing local layouts into the remote namespace
      await storage.importLayouts({
        fromNamespace: "local",
        toNamespace: "remote-default-layouts",
      });

      // Then the remote namespace still has exactly one "Default" and the source is emptied
      const target = await storage.list("remote-default-layouts");
      const source = await storage.list("local");
      expect(target.filter((l) => l.name === "Default")).toHaveLength(1);
      expect(target.map((l) => l.id)).toEqual(["remote-default"]);
      expect(source).toHaveLength(0);
    });

    it("drops a duplicate of a layout that an earlier app version stored", async () => {
      const storage = new IdbLayoutStorage();
      const local = makeLayout("local-notes", "Notes");
      local.baseline.data = {
        ...local.baseline.data,
        configById: { "Notes!a": { markdown: "hello" } },
        version: LAYOUT_VERSION,
      };
      const earlier = makeLayout("remote-notes", "Notes");
      earlier.baseline.data = {
        ...local.baseline.data,
        configById: { "Notes!a": { text: "hello" } },
        version: 2,
      };
      await storage.put("local", local);
      await storage.put("remote-default-layouts", earlier);

      await storage.importLayouts({
        fromNamespace: "local",
        toNamespace: "remote-default-layouts",
      });

      const target = await storage.list("remote-default-layouts");
      expect(target.map((l) => l.id)).toEqual(["remote-notes"]);
      expect(await storage.list("local")).toHaveLength(0);
    });

    it("imports a same-named layout with different data under a new name", async () => {
      // Given a "Default" in both namespaces whose data differs
      const storage = new IdbLayoutStorage();
      const edited = makeLayout("local-default", "Default");
      edited.baseline.data.globalVariables = { edited: true };
      await storage.put("local", edited);
      await storage.put("remote-default-layouts", makeLayout("remote-default", "Default"));

      // When importing local layouts into the remote namespace
      await storage.importLayouts({
        fromNamespace: "local",
        toNamespace: "remote-default-layouts",
      });

      // Then the local layout survives under a suffixed name
      const target = await storage.list("remote-default-layouts");
      expect(target.map((l) => l.name).sort()).toEqual(["Default", "Default (local)"]);
      expect(target.find((l) => l.id === "local-default")?.baseline.data.globalVariables).toEqual({
        edited: true,
      });
      expect(await storage.list("local")).toHaveLength(0);
    });
  });
});
