// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// End to end through LayoutManager: share, rename, reload, sync, against an in-memory server
// that follows openapi.yaml (revisions, ETags, list versions).

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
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
      layouts.set(existing.id, updated);
      version++;
      return json(200, updated, { ETag: `"${updated.revision}"` });
    }
    layouts.delete(existing.id);
    version++;
    return new Response(undefined, { status: 204 });
  };
  return { layouts, handle };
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
  function device(access: "read" | "write" | "none" = "write") {
    const local = new StoredLayoutStorage(LayoutManager.LOCAL_STORAGE_NAMESPACE, []);
    const open = (current: typeof access) => {
      const remote = new OrganizationLayoutStorage(
        createOrganizationApiClient("https://api.example.com", async () => "token"),
        current === "none"
          ? session
          : { ...session, personal: { id: "space", permissions: permissions[current] } },
      );
      const manager = new LayoutManager({ local, remote });
      manager.setOnline({ online: true });
      return manager;
    };
    const manager = open(access);
    return {
      manager,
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
    const withoutSpace = laptop.open("none");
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
});
