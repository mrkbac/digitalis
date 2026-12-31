// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// End to end through LayoutManager: share, rename, reload, sync, against an in-memory server
// that follows openapi.yaml (revisions, ETags, list versions).

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import {
  defaultLayout,
  isUntouchedDefault,
} from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import LayoutManager from "@digitalis/suite-base/services/LayoutManager/LayoutManager";
import MockLayoutStorage from "@digitalis/suite-base/services/MockLayoutStorage";
import { migrateLayout, migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

import { OrganizationLayoutStorage } from "./OrganizationLayoutStorage";
import { Schemas, createOrganizationApiClient } from "./client";

const me = { id: "user-1", displayName: "Me" };
const session: Schemas["CurrentSession"] = {
  user: me,
  links: [],
  organizations: [
    { id: "team", displayName: "Team", permissions: ["layouts:read", "layouts:write"] },
  ],
};

type StoredLayout = Schemas["Layout"];

/** Minimal organization API server. */
function fakeServer() {
  const layouts = new Map<string, StoredLayout>();
  const deleted = new Map<string, Schemas["DeletedLayout"]>();
  const versions: Schemas["LayoutVersion"][] = [];
  let nextVersion = 1;
  const keepVersion = (layout: StoredLayout) => {
    const id = String(nextVersion++);
    const { displayName, data, updatedAt: savedAt } = layout;
    versions.unshift({ id, layoutId: layout.id, displayName, data, savedAt, savedBy: me });
    return { id, displayName };
  };
  let version = 0;
  let clock = Date.parse("2026-12-24T00:00:00Z");
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean); // v1 organizations <id> layouts [id]
    if (url.pathname === "/v1/me/favorite-layouts") {
      return json(200, { items: [], nextCursor: null });
    }
    const id = parts[4];
    const organizationId = parts[2]!;
    if (request.method === "DELETE" && (parts[3] === "deleted-layouts" || parts[6] != undefined)) {
      const problem = (status: number) =>
        json(status, { type: "/problems/x", title: "No", status });
      const own = versions.filter((v) => v.layoutId === id);
      const erased = parts[6] == undefined ? own : own.filter((v) => v.id === parts[6]);
      const record = deleted.get(id!);
      if (parts[6] == undefined ? !record : erased.length === 0) {
        return problem(404);
      }
      if (parts[6] == undefined && request.headers.get("If-Match") !== `"${own[0]?.id}"`) {
        return problem(412);
      }
      versions.splice(0, versions.length, ...versions.filter((v) => !erased.includes(v)));
      if (record) {
        deleted.set(id!, { ...record, lastVersion: versions.find((v) => v.layoutId === id) });
      }
      return new Response(undefined, { status: 204 });
    }
    if (parts[3] === "deleted-layouts") {
      const items = [...deleted.values()].filter((l) => l.organizationId === organizationId);
      return json(200, { items, nextCursor: null });
    }
    if (parts[5] === "versions") {
      const items = versions.filter((v) => v.layoutId === id);
      return json(200, parts[6] ? items.find((v) => v.id === parts[6]) : { items });
    }
    // Every write gets its own time, like writes from different devices.
    const now = new Date(clock++).toISOString();
    if (request.method === "GET" && id == undefined) {
      const etag = `W/"${version}"`;
      if (request.headers.get("If-None-Match") === etag) {
        return new Response(undefined, { status: 304 });
      }
      const own = [...layouts.values()].filter((l) => l.organizationId === organizationId);
      const items = own.map(({ data: _data, ...summary }) => summary);
      return json(200, { items, nextCursor: null }, { ETag: etag });
    }
    if (request.method === "POST") {
      const body = (await request.json()) as Schemas["LayoutCreate"];
      const current = layouts.get(body.id.toLowerCase());
      if (current) {
        return json(409, {
          type: "/problems/already-exists",
          title: "Exists",
          status: 409,
          current,
        });
      }
      const layout: StoredLayout = {
        ...body,
        id: body.id.toLowerCase(),
        organizationId,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        createdBy: me,
        updatedBy: me,
      };
      layouts.set(layout.id, layout);
      deleted.delete(layout.id);
      version++;
      return json(201, layout, { ETag: `"1"` });
    }
    const existing = id != undefined ? layouts.get(id) : undefined;
    if (!existing) {
      return json(404, { type: "/problems/not-found", title: "Not found", status: 404 });
    }
    if (request.method === "GET") {
      return json(200, existing, { ETag: `"${existing.revision}"` });
    }
    if (request.headers.get("If-Match") !== `"${existing.revision}"`) {
      return json(412, {
        type: "/problems/revision-mismatch",
        title: "Stale",
        status: 412,
        current: existing,
      });
    }
    if (request.method === "PUT") {
      const body = (await request.json()) as Schemas["LayoutWrite"];
      const updated = { ...existing, ...body, revision: existing.revision + 1, updatedAt: now };
      keepVersion(existing);
      layouts.set(existing.id, updated);
      version++;
      return json(200, updated, { ETag: `"${updated.revision}"` });
    }
    layouts.delete(existing.id);
    deleted.set(existing.id, {
      id: existing.id,
      organizationId,
      deletedAt: now,
      deletedBy: me,
      lastVersion: keepVersion(existing),
    });
    version++;
    return new Response(undefined, { status: 204 });
  };
  /** The server loses layouts, e.g. to a database that is reset: nobody deleted them. */
  const lose = () => {
    layouts.clear();
    version++;
  };
  return { layouts, handle, lose };
}

/** Reads go through migrateLayout and a structured clone, like IdbLayoutStorage. */
class StoredLayoutStorage extends MockLayoutStorage {
  public override async list(namespace: string): Promise<readonly Layout[]> {
    return (await super.list(namespace)).map((layout) => migrateLayout(structuredClone(layout)));
  }

  public override async get(namespace: string, id: string): Promise<Layout | undefined> {
    const layout = await super.get(namespace, id);
    return layout && migrateLayout(structuredClone(layout));
  }
}

describe("organization layouts through LayoutManager", () => {
  it("preserves script approval across devices, updates, and personal copies", async () => {
    const server = fakeServer();
    globalThis.fetch = (async (input: Request) => await server.handle(input)) as typeof fetch;
    const open = () => {
      const remote = new OrganizationLayoutStorage(
        createOrganizationApiClient("https://api.example.com", async () => "token"),
        session,
      );
      const local = new StoredLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []);
      const manager = new LayoutManager({ local, remote });
      manager.setOnline({ online: true });
      return manager;
    };

    const firstDevice = open();
    const shared = await firstDevice.saveNewLayout({
      name: "Shared",
      data: LayoutBuilder.data(),
      permission: "ORG_WRITE",
      organizationId: "team",
      untrusted: true,
    });
    expect(shared.untrusted).toBe(true);
    expect(server.layouts.get(shared.id)?.data.untrusted).toBe(true);

    const secondDevice = open();
    await secondDevice.syncWithRemote(new AbortController().signal);
    expect((await secondDevice.getLayout(shared.id))?.untrusted).toBe(true);
    await secondDevice.updateLayout({ id: shared.id, name: "Renamed", data: LayoutBuilder.data() });
    await secondDevice.overwriteLayout({ id: shared.id });
    expect(server.layouts.get(shared.id)?.data.untrusted).toBe(true);

    const thirdDevice = open();
    const fetched = await thirdDevice.getLayout(shared.id);
    expect(fetched?.untrusted).toBe(true);
    expect(fetched?.baseline.data).not.toHaveProperty("untrusted");
    const personal = await thirdDevice.makePersonalCopy({ id: shared.id, name: "Personal" });
    expect(personal.untrusted).toBe(true);
  });

  it("keeps a shared and renamed layout after a reload", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const server = fakeServer();
    globalThis.fetch = (async (input: Request) => await server.handle(input)) as typeof fetch;
    const browserStorage = new StoredLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []);

    const open = () => {
      const client = createOrganizationApiClient("https://api.example.com", async () => "token");
      const storage = new OrganizationLayoutStorage(client, session);
      const manager = new LayoutManager({
        local: browserStorage,
        remote: storage,
        remoteFavorites: storage,
      });
      manager.setOnline({ online: true });
      return manager;
    };

    // Before login the app runs local-only on the same browser storage.
    const localOnly = new LayoutManager({ local: browserStorage, remote: undefined });
    await localOnly.getLayouts();

    const first = open();
    await first.syncWithRemote(new AbortController().signal);
    const shared = await first.saveNewLayout({
      name: "Shared",
      data: LayoutBuilder.data(),
      permission: "ORG_WRITE",
      organizationId: "team",
    });
    await first.updateLayout({ id: shared.id, name: "Renamed", data: undefined });
    await first.syncWithRemote(new AbortController().signal);
    expect((await first.getLayouts()).map((l) => l.name)).toEqual(["Renamed"]);

    // Reload: a fresh session object and LayoutManager over the same browser storage.
    const second = open();
    expect((await second.getLayouts()).map((l) => l.name)).toEqual(["Renamed"]);
    await second.syncWithRemote(new AbortController().signal);
    expect((await second.getLayouts()).map((l) => [l.name, l.organizationId])).toEqual([
      ["Renamed", "team"],
    ]);
    expect([...server.layouts.values()].map((l) => l.displayName)).toEqual(["Renamed"]);
  });
});

/** As it comes back from storage and server: migrated, and without undefined values. */
function layoutData(): LayoutData {
  return JSON.parse(JSON.stringify(migratePanelsState(LayoutBuilder.data())) ?? "") as LayoutData;
}

describe("personal layouts across devices", () => {
  const permissions = { write: ["layouts:read", "layouts:write"], read: ["layouts:read"] };
  let server: ReturnType<typeof fakeServer>;

  beforeEach(() => {
    server = fakeServer();
    globalThis.fetch = (async (input: Request) => await server.handle(input)) as typeof fetch;
  });

  /** A browser with its own storage, signed in to the same account. */
  function device(
    access: "read" | "write" | "none" = "write",
    { layoutHistoryDays }: { layoutHistoryDays?: number } = { layoutHistoryDays: 30 },
  ) {
    const local = new StoredLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []);
    const open = (current: typeof access) => {
      const remote = new OrganizationLayoutStorage(
        createOrganizationApiClient("https://api.example.com", async () => "token"),
        current === "none"
          ? { ...session, layoutHistoryDays }
          : {
              ...session,
              layoutHistoryDays,
              personal: { id: "space", permissions: permissions[current] },
            },
      );
      const manager = new LayoutManager({ local, remote });
      manager.setOnline({ online: true });
      return { manager, remote };
    };
    const { manager, remote } = open(access);
    return {
      manager,
      remote,
      local,
      open,
      sync: async () => {
        await manager.syncWithRemote(new AbortController().signal);
      },
      create: async (name: string, data = layoutData()) =>
        await manager.saveNewLayout({ name, data, permission: "CREATOR_WRITE" }),
      /** Edits a layout and saves it. */
      save: async (id: Layout["id"], data = layoutData()) => {
        await manager.updateLayout({ id, name: undefined, data });
        await manager.overwriteLayout({ id });
        return data;
      },
      contents: async () =>
        Object.fromEntries((await manager.getLayouts()).map((l) => [l.name, l.baseline.data])),
    };
  }

  it("brings a new, changed, renamed and deleted layout to the other device", async () => {
    const [laptop, phone] = [device(), device()];
    const layout = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    expect(await phone.manager.getLayout(layout.id)).toMatchObject({
      name: "Mine",
      permission: "CREATOR_WRITE",
      baseline: { data: layout.baseline.data },
    });
    expect((await phone.manager.getLayout(layout.id))?.organizationId).toBeUndefined();

    const shown = vi.fn();
    laptop.manager.on("change", shown);
    const data = await phone.save(layout.id);
    await phone.manager.updateLayout({ id: layout.id, name: "Renamed", data: undefined });
    await phone.sync();
    await laptop.sync();
    expect(await laptop.contents()).toEqual({ Renamed: data });
    // An open layout shows the new version.
    expect(shown).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "revert",
        updatedLayout: expect.objectContaining({ id: layout.id, name: "Renamed" }),
      }),
    );

    await laptop.manager.deleteLayout({ id: layout.id });
    await laptop.sync();
    await phone.sync();
    expect(await phone.contents()).toEqual({});
    expect(server.layouts.size).toBe(0);
  });

  it("keeps both versions when two devices saved the same layout", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();

    const fromPhone = await phone.save(id);
    const fromLaptop = await laptop.save(id);
    await phone.sync();
    await laptop.sync();
    await phone.sync();

    const both = { Mine: fromLaptop, "Mine (other device)": fromPhone };
    expect(await laptop.contents()).toEqual(both);
    expect(await phone.contents()).toEqual(both);
  });

  it("doesn't overwrite a version saved while the sync runs", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    const fromLaptop = await laptop.save(id);
    const fromPhone = await phone.save(id);

    // The phone's save arrives after the laptop has read the list.
    const { handle } = server;
    let isIntercepted = false;
    server.handle = async (request) => {
      if (request.method === "PUT" && !isIntercepted) {
        isIntercepted = true;
        await phone.sync();
      }
      return await handle(request);
    };
    await laptop.sync();
    await laptop.sync();
    expect(await laptop.contents()).toEqual({
      Mine: fromLaptop,
      "Mine (other device)": fromPhone,
    });
  });

  it("keeps unsaved edits when the other device saves, and both versions once they are saved", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    const unsaved = layoutData();
    await laptop.manager.updateLayout({ id, name: undefined, data: unsaved });
    const fromPhone = await phone.save(id);
    await phone.sync();
    await laptop.sync();
    expect((await laptop.manager.getLayout(id))?.working?.data).toEqual(unsaved);

    await laptop.manager.overwriteLayout({ id });
    await laptop.sync();
    expect(await laptop.contents()).toEqual({ Mine: unsaved, "Mine (other device)": fromPhone });
  });

  it("lets a change win over a deletion", async () => {
    const [laptop, phone] = [device(), device()];
    const saved = await laptop.create("Saved");
    const edited = await laptop.create("Edited");
    await laptop.sync();
    await phone.sync();

    const data = await phone.save(saved.id);
    await phone.manager.updateLayout({
      id: edited.id,
      name: undefined,
      data: layoutData(),
    });
    await laptop.manager.deleteLayout({ id: saved.id });
    await laptop.manager.deleteLayout({ id: edited.id });
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    expect(await laptop.contents()).toEqual({ Saved: data, Edited: edited.baseline.data });
    expect((await phone.manager.getLayout(edited.id))?.working).toBeDefined();
  });

  it("restores a layout deleted here that the other device changed since", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    const data = await phone.save(id);
    await phone.sync();
    await laptop.manager.deleteLayout({ id });
    await laptop.sync();
    expect(await laptop.contents()).toEqual({ Mine: data });
    expect(server.layouts.size).toBe(1);
  });

  it("adds a new device's layouts without duplicating the untouched Default", async () => {
    const [laptop, phone] = [device(), device()];
    const own = await laptop.create("Default");
    const camera = await laptop.create("Camera");
    await laptop.sync();

    const pristine = await phone.create("Default", defaultLayout);
    await phone.create("Camera", camera.baseline.data);
    const other = await phone.create("Camera");
    const changed = vi.fn();
    phone.manager.on("change", changed);
    await phone.sync();
    const all = {
      Default: own.baseline.data,
      Camera: camera.baseline.data,
      "Camera (2)": other.baseline.data,
    };
    expect(await phone.contents()).toEqual(all);
    expect(changed).toHaveBeenCalledWith({
      type: "delete",
      layoutId: pristine.id,
      replacedBy: own.id,
    });
    await laptop.sync();
    expect(await laptop.contents()).toEqual(all);
  });

  it("recognizes layouts on the server that an earlier app version saved", async () => {
    const laptop = device();
    const stored = await laptop.create("Default", defaultLayout);
    const notes = await laptop.create("Notes", {
      ...layoutData(),
      configById: { "Notes!a": { markdown: "hello" } },
    });
    await laptop.sync();
    server.layouts.get(stored.id)!.data.version = 2;
    Object.assign(server.layouts.get(notes.id)!.data, {
      version: 2,
      configById: { "Notes!a": { text: "hello" } },
    });

    const phone = device();
    const opened = await phone.manager.getLayout(stored.id);
    expect(opened && isUntouchedDefault(opened)).toBe(true);

    const tablet = device();
    await tablet.create("Notes", notes.baseline.data);
    await tablet.sync();
    expect((await tablet.manager.getLayouts()).map(({ id }) => id).sort()).toEqual(
      [stored.id, notes.id].sort(),
    );
    expect(server.layouts.size).toBe(2);
  });

  it("only reads with read-only access and keeps changes on the device", async () => {
    const [laptop, preview] = [device(), device("read")];
    const { id } = await laptop.create("Mine");
    const deleted = await laptop.create("Deleted");
    await laptop.sync();
    await preview.sync();

    const data = await preview.save(id);
    await preview.create("New");
    await preview.manager.deleteLayout({ id: deleted.id });
    await laptop.save(id);
    await laptop.sync();
    await preview.sync();
    expect(await preview.contents()).toMatchObject({ Mine: data, New: expect.anything() });
    expect(Object.keys(await preview.contents())).toHaveLength(2);
    expect([...server.layouts.values()].map((l) => l.displayName)).toEqual(["Mine", "Deleted"]);
  });

  it("leaves personal layouts alone when the server offers no personal space", async () => {
    const laptop = device();
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    const { manager: withoutSpace } = laptop.open("none");
    await withoutSpace.syncWithRemote(new AbortController().signal);
    expect((await withoutSpace.getLayout(id))?.name).toBe("Mine");
  });

  it("syncs the other layouts when the server refuses one", async () => {
    const [laptop, phone] = [device(), device()];
    await laptop.create("Too large");
    const small = await laptop.create("Small");
    const { handle } = server;
    server.handle = async (request) =>
      request.method === "POST" && (await request.clone().text()).includes("Too large")
        ? new Response('{"title":"Layout is too large"}', {
            status: 413,
            headers: { "Content-Type": "application/problem+json" },
          })
        : await handle(request);
    await expect(laptop.sync()).rejects.toThrow('Layout "Too large" was not synced');
    await phone.sync();
    expect(await phone.contents()).toEqual({ Small: small.baseline.data });
    expect(Object.keys(await laptop.contents())).toEqual(["Too large", "Small"]);
  });

  it("syncs shared layouts while the personal space fails, and the other way round", async () => {
    const [laptop, phone] = [device(), device()];
    await laptop.create("Mine");
    await laptop.manager.saveNewLayout({
      name: "Shared",
      data: layoutData(),
      permission: "ORG_WRITE",
      organizationId: "team",
    });
    await laptop.sync();
    const { handle } = server;
    const failFor = (id: string) => {
      server.handle = async (request) =>
        request.url.includes(`/organizations/${id}/`)
          ? new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })
          : await handle(request);
    };
    failFor("space");
    const shown = vi.fn();
    phone.manager.on("change", shown);
    await expect(phone.sync()).rejects.toThrow("500");
    expect(Object.keys(await phone.contents())).toEqual(["Shared"]);
    expect(shown).toHaveBeenCalledWith({ type: "change", updatedLayout: undefined });

    const tablet = device();
    failFor("team");
    await expect(tablet.sync()).rejects.toThrow("500");
    expect(Object.keys(await tablet.contents())).toEqual(["Mine"]);
    // Missing results are not deletions.
    failFor("space");
    await expect(tablet.sync()).rejects.toThrow("500");
    expect(Object.keys(await tablet.contents())).toEqual(["Mine", "Shared"]);
  });

  it("uploads layouts again that the server lost, instead of removing them", async () => {
    const [laptop, phone] = [device(), device()];
    const layout = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    server.lose();
    await phone.sync();
    await laptop.sync();
    expect(await phone.contents()).toEqual({ Mine: layout.baseline.data });
    expect(await laptop.contents()).toEqual({ Mine: layout.baseline.data });
    expect([...server.layouts.keys()]).toEqual([layout.id]);
  });

  it("keeps a shared layout the server lost, and removes a deleted one", async () => {
    const [laptop, phone] = [device(), device()];
    const share = async (name: string) =>
      await laptop.manager.saveNewLayout({
        name,
        data: layoutData(),
        permission: "ORG_WRITE",
        organizationId: "team",
      });
    const deleted = await share("Deleted");
    await share("Lost");
    await phone.sync();
    await laptop.manager.deleteLayout({ id: deleted.id });
    server.lose();
    await phone.sync();
    expect(Object.keys(await phone.contents())).toEqual(["Lost"]);
  });

  it("removes missing layouts when the server doesn't record deletions", async () => {
    const laptop = device("write", {});
    await laptop.create("Mine");
    await laptop.sync();
    server.lose();
    await laptop.sync();
    expect(await laptop.contents()).toEqual({});
    expect(laptop.remote.canRestoreDeleted()).toBe(false);
  });

  it("restores a deleted layout on every device", async () => {
    const [laptop, phone] = [device(), device()];
    const layout = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    await laptop.manager.deleteLayout({ id: layout.id });
    await laptop.sync();
    await phone.sync();
    expect(await phone.contents()).toEqual({});

    const [deleted] = await phone.remote.getDeletedLayouts();
    expect(deleted).toMatchObject({ id: layout.id, name: "Mine", deletedBy: "Me" });
    await phone.remote.restoreDeletedLayout(deleted!);
    await phone.sync();
    await laptop.sync();
    expect(await phone.contents()).toEqual({ Mine: layout.baseline.data });
    expect(await laptop.contents()).toEqual({ Mine: layout.baseline.data });
    expect(await phone.remote.getDeletedLayouts()).toEqual([]);
  });

  it("restores an older version, keeps the replaced one, and shows it if the layout is open", async () => {
    const [laptop, phone] = [device(), device()];
    const { id, baseline } = await laptop.create("Mine");
    await laptop.sync();
    const newer = await laptop.save(id);
    await laptop.sync();
    const shown = vi.fn();
    laptop.manager.on("change", shown);

    const [version] = await laptop.remote.getLayoutVersions(id);
    const { data } = await laptop.remote.getLayoutVersion(id, version!.id);
    await laptop.manager.restoreVersion({ id, data });
    expect(shown).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "revert",
        updatedLayout: expect.objectContaining({ id, working: undefined }),
      }),
    );
    await laptop.sync();
    await phone.sync();
    expect(await phone.contents()).toEqual({ Mine: baseline.data });
    const [replaced] = await laptop.remote.getLayoutVersions(id);
    expect((await laptop.remote.getLayoutVersion(id, replaced!.id)).data).toEqual(newer);
  });

  it("doesn't restore over unsaved changes, and asks again before scripts of an untrusted version run", async () => {
    const laptop = device();
    const { id, baseline } = await laptop.create("Mine");
    const edit = layoutData();
    await laptop.manager.updateLayout({ id, name: undefined, data: edit });
    await expect(laptop.manager.restoreVersion({ id, data: baseline.data })).rejects.toThrow(
      "Save or revert",
    );
    expect((await laptop.manager.getLayout(id))?.working?.data).toEqual(edit);
    await laptop.manager.overwriteLayout({ id });
    const restored = await laptop.manager.restoreVersion({
      id,
      data: baseline.data,
      untrusted: true,
    });
    expect(restored).toMatchObject({ untrusted: true, baseline: { data: baseline.data } });
  });

  describe("restoring a shared layout", () => {
    const share = async ({ manager }: ReturnType<typeof device>) =>
      await manager.saveNewLayout({
        name: "Shared",
        data: layoutData(),
        permission: "ORG_WRITE",
        organizationId: "team",
      });

    it("brings it back to a device that kept it for its unsaved edits", async () => {
      const [laptop, phone] = [device(), device()];
      const { id } = await share(laptop);
      await phone.sync();
      const edit = layoutData();
      await phone.manager.updateLayout({ id, name: undefined, data: edit });
      await laptop.manager.deleteLayout({ id });
      await phone.sync();
      expect((await phone.manager.getLayout(id))?.syncInfo?.status).toBe("remotely-deleted");
      const [deleted] = await laptop.remote.getDeletedLayouts();
      await laptop.remote.restoreDeletedLayout(deleted!);
      await phone.sync();
      expect(await phone.manager.getLayout(id)).toMatchObject({
        syncInfo: { status: "tracked" },
        working: { data: edit },
      });
    });

    it("changes nothing here when the server refuses an older version, so a retry works", async () => {
      const [laptop, phone] = [device(), device()];
      const { id, baseline } = await share(laptop);
      await phone.sync();
      const version = { id, data: baseline.data };
      const fromPhone = await phone.save(id);
      const newer = { ...server.layouts.get(id)!, updatedBy: { id: "other", displayName: "Bob" } };
      server.layouts.set(id, newer);
      await expect(laptop.manager.restoreVersion(version)).rejects.toThrow("Someone else changed");
      expect(server.layouts.get(id)?.data).toEqual(fromPhone);
      expect((await laptop.manager.getLayout(id))?.working).toBeUndefined();
      await laptop.manager.restoreVersion(version);
      expect(server.layouts.get(id)?.data).toEqual(baseline.data);
    });
  });

  describe("unsaved edits of a shared layout", () => {
    /** Someone else changes the layout on the server. */
    const changeElsewhere = (id: string, change: Partial<StoredLayout>) => {
      const current = server.layouts.get(id)!;
      server.layouts.set(id, {
        ...current,
        revision: current.revision + 1,
        updatedAt: "2026-12-24T12:00:00.000Z",
        updatedBy: { id: "other", displayName: "Bob" },
        ...change,
      });
    };
    const share = async (manager: LayoutManager) =>
      await manager.saveNewLayout({
        name: "Shared",
        data: layoutData(),
        permission: "ORG_WRITE",
        organizationId: "team",
      });
    /** Runs `action` once the list of the next sync was read. */
    const duringNextSync = (action: () => Promise<unknown>) => {
      const { handle } = server;
      server.handle = async (request) => {
        const response = await handle(request);
        if (request.method === "GET" && request.url.endsWith("/team/layouts")) {
          server.handle = handle;
          await action();
        }
        return response;
      };
    };

    it("stay when saving them is refused, and saving again replaces the other version", async () => {
      const { manager } = device();
      const { id } = await share(manager);
      const edit = layoutData();
      const theirs = layoutData();
      await manager.updateLayout({ id, name: undefined, data: edit });
      changeElsewhere(id, { data: theirs });

      await expect(manager.overwriteLayout({ id })).rejects.toThrow("Someone else changed");
      expect(server.layouts.get(id)?.data).toEqual(theirs);
      expect(await manager.getLayout(id)).toMatchObject({
        baseline: { data: theirs },
        working: { data: edit },
      });

      await manager.overwriteLayout({ id });
      expect(server.layouts.get(id)?.data).toEqual(edit);
      expect((await manager.getLayout(id))?.working).toBeUndefined();
    });

    it("count as saved when someone else saved the same", async () => {
      const { manager } = device();
      const { id } = await share(manager);
      const edit = layoutData();
      await manager.updateLayout({ id, name: undefined, data: edit });
      changeElsewhere(id, { data: edit });

      expect((await manager.overwriteLayout({ id })).working).toBeUndefined();
    });

    it("stay when a rename is refused, which works the second time", async () => {
      const { manager } = device();
      const { id } = await share(manager);
      const edit = layoutData();
      const theirs = layoutData();
      await manager.updateLayout({ id, name: undefined, data: edit });
      changeElsewhere(id, { data: theirs });

      const rename = async () =>
        await manager.updateLayout({ id, name: "Renamed", data: undefined });
      await expect(rename()).rejects.toThrow("Someone else changed");
      expect((await manager.getLayout(id))?.working?.data).toEqual(edit);

      await rename();
      expect(server.layouts.get(id)).toMatchObject({ displayName: "Renamed", data: theirs });
      expect((await manager.getLayout(id))?.working?.data).toEqual(edit);
    });

    it.each(["stored", "still being stored"])(
      "stay when the layout was deleted elsewhere and they are %s while it syncs",
      async (when) => {
        const [laptop, phone] = [device(), device()];
        const { id } = await share(laptop.manager);
        await phone.sync();
        await laptop.manager.deleteLayout({ id });
        const data = layoutData();
        let edit: Promise<unknown> | undefined;
        if (when === "stored") {
          duringNextSync(
            async () => await phone.manager.updateLayout({ id, name: undefined, data }),
          );
        } else {
          phone.manager.on("saveedits", () => {
            edit ??= phone.manager.updateLayout({ id, name: undefined, data });
          });
        }
        const deleted = vi.fn();
        phone.manager.on("change", ({ type }) => {
          if (type === "delete") {
            deleted();
          }
        });

        await phone.sync();
        await edit;
        await phone.sync();
        expect(await phone.manager.getLayout(id)).toMatchObject({
          syncInfo: { status: "remotely-deleted" },
          working: { data },
        });
        expect(deleted).not.toHaveBeenCalled();
      },
    );

    it("stay saved when they are saved while a sync brings an older version", async () => {
      const { manager, remote, sync } = device();
      const { id } = await share(manager);
      const edit = layoutData();
      await manager.updateLayout({ id, name: undefined, data: edit });
      changeElsewhere(id, { data: layoutData() });
      // The save comes after the sync has read their version.
      const getLayouts = remote.getLayouts.bind(remote);
      vi.spyOn(remote, "getLayouts").mockImplementationOnce(async () => {
        const layouts = await getLayouts();
        await manager.overwriteLayout({ id });
        return layouts;
      });

      await sync();
      expect(server.layouts.get(id)?.data).toEqual(edit);
      expect((await manager.getLayout(id))?.baseline.data).toEqual(edit);
    });

    it("stay when the layout was opened while it syncs", async () => {
      const [laptop, phone] = [device(), device()];
      const { id } = await share(laptop.manager);
      const data = layoutData();
      duringNextSync(async () => {
        await phone.manager.getLayout(id);
        await phone.manager.updateLayout({ id, name: undefined, data });
      });

      await phone.sync();
      expect((await phone.manager.getLayout(id))?.working?.data).toEqual(data);
    });
  });

  it("doesn't restore a deleted layout over one that is back with other content", async () => {
    const laptop = device();
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await laptop.manager.deleteLayout({ id });
    await laptop.sync();
    const [deleted] = await laptop.remote.getDeletedLayouts();
    await laptop.remote.restoreDeletedLayout(deleted!);
    await laptop.remote.restoreDeletedLayout(deleted!); // the same content is fine
    await laptop.sync();
    const changed = await laptop.save(id);
    await laptop.sync();
    await expect(laptop.remote.restoreDeletedLayout(deleted!)).rejects.toThrow("already restored");
    expect(server.layouts.get(id)?.data).toEqual(changed);
  });

  it("neither removes nor uploads layouts while it can't tell what was deleted", async () => {
    const [laptop, phone] = [device(), device()];
    await laptop.create("Mine");
    const { id } = await laptop.manager.saveNewLayout({
      name: "Shared",
      data: layoutData(),
      permission: "ORG_WRITE",
      organizationId: "team",
    });
    await laptop.sync();
    await phone.sync();
    server.lose();
    const { handle } = server;
    server.handle = async (request) =>
      request.url.includes("deleted-layouts") ? Response.error() : await handle(request);
    const added = await laptop.manager.saveNewLayout({
      name: "Added",
      data: layoutData(),
      permission: "ORG_WRITE",
      organizationId: "team",
    });
    await expect(phone.sync()).rejects.toThrow();
    // What the server does list still syncs.
    expect(Object.keys(await phone.contents()).sort()).toEqual(["Added", "Mine", "Shared"]);
    expect([...server.layouts.keys()]).toEqual([added.id]);
    expect((await phone.manager.getLayout(id))?.syncInfo?.status).toBe("tracked");
  });

  it("doesn't bring a permanently deleted layout back from a device that was offline", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    await laptop.save(id);
    await laptop.sync();
    await laptop.manager.deleteLayout({ id });
    await laptop.sync();
    const [deleted] = await laptop.remote.getDeletedLayouts();
    expect(await laptop.remote.eraseDeletedLayout(deleted!)).toBe(true);
    expect(await laptop.remote.getDeletedLayouts()).toEqual([]);
    await phone.sync();
    expect(await phone.contents()).toEqual({});
    expect(server.layouts.size).toBe(0);
  });

  it("doesn't erase the history of a layout that was restored in the meantime", async () => {
    const laptop = device();
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await laptop.manager.deleteLayout({ id });
    await laptop.sync();
    const [deleted] = await laptop.remote.getDeletedLayouts();
    await laptop.remote.restoreDeletedLayout(deleted!);
    expect(await laptop.remote.eraseDeletedLayout(deleted!)).toBe(false);
    expect(await laptop.remote.getLayoutVersions(id)).toHaveLength(1);
    // Nor of one that was changed and deleted again.
    await laptop.sync();
    await laptop.save(id);
    await laptop.manager.deleteLayout({ id });
    await laptop.sync();
    expect(await laptop.remote.eraseDeletedLayout(deleted!)).toBe(false);
    expect(await laptop.remote.getDeletedLayouts()).toHaveLength(1);
  });

  it("erases one older version of a layout", async () => {
    const laptop = device();
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    for (let i = 0; i < 2; i++) {
      await laptop.save(id);
      await laptop.sync();
    }
    const [newer, older] = await laptop.remote.getLayoutVersions(id);
    await laptop.remote.eraseLayoutVersion(id, older!.id);
    expect(await laptop.remote.getLayoutVersions(id)).toEqual([newer]);
    await laptop.remote.eraseLayoutVersion(id, older!.id); // already gone

    // Without access anymore, 404 doesn't mean that it is gone.
    server.handle = async () =>
      new Response("{}", {
        status: 404,
        headers: { "Content-Type": "application/problem+json" },
      });
    await expect(laptop.remote.eraseLayoutVersion(id, newer!.id)).rejects.toThrow("404");
  });

  it("doesn't restore a version while an edit is still being stored", async () => {
    const laptop = device();
    const { id, baseline } = await laptop.create("Mine");
    const edit = layoutData();
    laptop.manager.on("saveedits", () => {
      void laptop.manager.updateLayout({ id, name: undefined, data: edit });
    });
    await expect(laptop.manager.restoreVersion({ id, data: baseline.data })).rejects.toThrow(
      "Save or revert",
    );
    await vi.waitFor(async () => {
      expect((await laptop.manager.getLayout(id))?.working?.data).toEqual(edit);
    });
  });

  it("keeps a Default that differs from the untouched one only in added panel settings", async () => {
    const [laptop, phone] = [device(), device()];
    await laptop.create("Default");
    await laptop.sync();
    const pristine = migratePanelsState(defaultLayout);
    const data = { ...pristine, configById: { ...pristine.configById, "Plot!new": { a: 1 } } };
    await phone.create("Default", data);
    await phone.sync();
    expect((await phone.contents())["Default (2)"]).toEqual(data);
  });

  it("doesn't drop a duplicate of a layout that is deleted here", async () => {
    const [laptop, phone] = [device(), device()];
    const { id, baseline } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    await phone.manager.deleteLayout({ id });
    await phone.create("Mine", baseline.data);
    await phone.sync();
    await phone.sync();
    expect(Object.values(await phone.contents())).toEqual([baseline.data]);
    expect(server.layouts.size).toBe(1);
  });

  it("keeps a deleted layout that comes back while its deletion is sent", async () => {
    const laptop = device();
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    const restored = await laptop.manager.getLayout(id);
    await laptop.manager.deleteLayout({ id });
    const { handle } = server;
    server.handle = async (request) => {
      if (request.method === "DELETE") {
        await laptop.local.put(
          `${LayoutManager.REMOTE_STORAGE_NAMESPACE_PREFIX}${me.id}`,
          restored!,
        );
      }
      return await handle(request);
    };
    await laptop.sync();
    expect(Object.keys(await laptop.contents())).toEqual(["Mine"]);
  });

  it.each(["reads", "deletes"])(
    "keeps an edit made while the sync %s the layout it replaces",
    async (step) => {
      const [laptop, phone] = [device(), device()];
      const { id: replacementId } = await laptop.create("Default");
      await laptop.sync();
      const { id } = await phone.create("Default", defaultLayout);
      const data = layoutData();
      // Held back until the manager asks for it, like the app does.
      let isEdited = false;
      const { local } = phone;
      const get = local.get.bind(local);
      local.get = async (namespace, layoutId) => {
        const layout = await get(namespace, layoutId);
        isEdited ||= step === "reads" && layoutId === replacementId && layout != undefined;
        return layout;
      };
      const remove = local.delete.bind(local);
      local.delete = async (namespace, layoutId) => {
        await remove(namespace, layoutId);
        isEdited ||= step === "deletes" && layoutId === id;
      };
      let update: Promise<Layout> | undefined;
      phone.manager.on("saveedits", () => {
        if (isEdited) {
          update ??= phone.manager.updateLayout({ id, name: undefined, data });
        }
      });
      await phone.sync();
      await update;
      expect((await phone.manager.getLayout(id))?.working?.data).toEqual(data);
      expect([...server.layouts.keys()]).toEqual([replacementId]);
    },
  );

  it("keeps an edit made while the sync takes over the server's version", async () => {
    const [laptop, phone] = [device(), device()];
    const { id } = await laptop.create("Mine");
    await laptop.sync();
    await phone.sync();
    await laptop.save(id);
    await laptop.sync();
    const data = layoutData();
    let update: Promise<Layout> | undefined;
    phone.manager.on("saveedits", () => {
      update ??= phone.manager.updateLayout({ id, name: undefined, data });
    });
    await phone.sync();
    await update;
    expect((await phone.manager.getLayout(id))?.working?.data).toEqual(data);
  });

  it("doesn't take a layout for uploaded that was changed after its upload got lost", async () => {
    const laptop = device();
    const { id, baseline } = await laptop.create("Mine");
    const { handle } = server;
    let isLost = false;
    server.handle = async (request) => {
      const response = await handle(request);
      if (request.method === "POST" && !isLost) {
        isLost = true;
        throw new TypeError("connection lost");
      }
      return response;
    };
    await expect(laptop.sync()).rejects.toThrow("connection lost");
    const data = await laptop.save(id);
    // The next list doesn't have the lost upload yet, so it is created again.
    server.handle = async (request) => {
      if (request.method === "GET" && request.url.endsWith("/space/layouts")) {
        server.handle = handle;
        return new Response('{"items":[],"nextCursor":null}', {
          headers: { "Content-Type": "application/json" },
        });
      }
      return await handle(request);
    };
    await expect(laptop.sync()).rejects.toThrow("409");
    await laptop.sync();
    expect(await laptop.contents()).toEqual({
      Mine: data,
      "Mine (other device)": baseline.data,
    });
  });

  it("makes one copy of the other version however often the upload fails, with a name that fits", async () => {
    const [laptop, phone] = [device(), device()];
    const name = "x".repeat(200);
    const { id } = await laptop.create(name);
    await laptop.sync();
    await phone.sync();
    await phone.save(id);
    await phone.sync();
    await laptop.save(id);
    const { handle } = server;
    server.handle = async (request) =>
      request.method === "PUT"
        ? new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })
        : await handle(request);
    await expect(laptop.sync()).rejects.toThrow("500");
    await expect(laptop.sync()).rejects.toThrow("500");
    server.handle = handle;
    await laptop.sync();
    const names = [...server.layouts.values()].map((l) => l.displayName);
    expect(names).toHaveLength(2);
    expect(names[1]).toMatch(/^x+… \(other device\)$/);
    expect(names[1]).toHaveLength(200);
  });
});
