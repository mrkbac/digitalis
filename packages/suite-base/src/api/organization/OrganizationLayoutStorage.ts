// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { pushAll } from "@digitalis/den/collection";
import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import {
  ISO8601Timestamp,
  Layout,
  layoutIsShared,
  layoutPermissionIsShared,
} from "@digitalis/suite-base/services/ILayoutStorage";
import { IRemoteLayoutFavoritesStorage } from "@digitalis/suite-base/services/IRemoteLayoutFavoritesStorage";
import {
  IRemoteLayoutStorage,
  RemoteLayout,
  SaveNewLayoutParams,
  UpdateLayoutRequest,
  UpdateLayoutResponse,
} from "@digitalis/suite-base/services/IRemoteLayoutStorage";
import {
  isSameData,
  isSameName,
} from "@digitalis/suite-base/services/LayoutManager/utils/planPersonalSync";
import { migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";
import {
  decodeLayoutTrust,
  encodeLayoutTrust,
  validateLayoutData,
} from "@digitalis/suite-base/util/layout";

import {
  OrganizationApiClient,
  OrganizationApiError,
  Schemas,
  cleanText,
  revisionETag,
} from "./client";

type ApiLayout = Schemas["Layout"];
type LayoutSummary = Schemas["LayoutSummary"];

export type DeletedLayout = {
  id: LayoutID;
  organizationId: string;
  /** Undefined for a personal layout. */
  organizationName: string | undefined;
  name: string;
  deletedAt: ISO8601Timestamp;
  deletedBy: string;
  versionId: string;
};

export type LayoutVersion = {
  id: string;
  name: string;
  savedAt: ISO8601Timestamp;
  savedBy: string;
};

/**
 * Layout data from the server, which any app version may have written, as this version stores it.
 * Local copies are converted too, so the two can be compared. Throws if it is not a valid layout.
 */
function toCurrentData(serverData: unknown): Pick<RemoteLayout, "data" | "untrusted"> {
  const { data, ...trust } = decodeLayoutTrust(validateLayoutData(serverData));
  return { data: migratePanelsState(data), ...trust };
}

/**
 * Layouts and favorites from every organization the user can read, and from their personal space, behind the existing
 * single-remote interfaces used by the LayoutManager.
 *
 * A layout's `externalId` is its id (layout ids are UUIDs, unique across organizations). The
 * organization and revision of each layout are remembered here, so callers never pass them.
 */
export class OrganizationLayoutStorage
  implements IRemoteLayoutStorage, IRemoteLayoutFavoritesStorage
{
  public readonly workspace: string;
  public readonly personalLayouts: "read" | "write" | undefined;

  /** For how many days the server can restore layouts. Undefined: it can't. */
  public readonly historyDays: number | undefined;

  /** Whether the server can erase deleted layouts and older versions before that. */
  public readonly canDeleteHistory: boolean;

  readonly #client: OrganizationApiClient;
  readonly #session: Schemas["CurrentSession"];
  /** Last seen full layout, by id. Used to skip refetching unchanged layouts. */
  readonly #layouts = new Map<string, ApiLayout>();
  /** Organization of each layout id, also filled from favorites. */
  readonly #organizationOf = new Map<string, string>();
  /** Last list ETag and its summaries, by organization id. */
  readonly #lists = new Map<string, { etag: string; items: LayoutSummary[] }>();

  public constructor(client: OrganizationApiClient, session: Schemas["CurrentSession"]) {
    this.#client = client;
    this.#session = session;
    this.workspace = session.user.id;
    this.historyDays = session.layoutHistoryDays;
    this.canDeleteHistory = session.canDeleteLayoutHistory === true;
    const permissions = session.personal?.permissions ?? [];
    if (permissions.includes("layouts:read")) {
      this.personalLayouts = permissions.includes("layouts:write") ? "write" : "read";
    }
  }

  /** Organizations the user can read layouts in, in display order. */
  public organizations(): Schemas["Organization"][] {
    return this.#session.organizations.filter((org) => org.permissions.includes("layouts:read"));
  }

  public organizationIdOf(layoutId: string): string | undefined {
    return this.#organizationOf.get(layoutId);
  }

  public canWrite(organizationId: string): boolean {
    return this.#session.organizations.some(
      (org) => org.id === organizationId && org.permissions.includes("layouts:write"),
    );
  }

  /** Whether there is any place whose deleted layouts the user can restore. */
  public canRestoreDeleted(): boolean {
    return (
      this.historyDays != undefined &&
      (this.personalLayouts === "write" || this.organizations().some(({ id }) => this.canWrite(id)))
    );
  }

  /** Whether older versions of this layout can be restored, and the layout itself once deleted. */
  public canRestore(layout: Layout): boolean {
    if (this.historyDays == undefined || layout.syncInfo?.lastRemoteSavedAt == undefined) {
      return false;
    }
    return layoutIsShared(layout)
      ? layout.organizationId != undefined && this.canWrite(layout.organizationId)
      : this.personalLayouts === "write";
  }

  public async findRemoved(missing: readonly Layout[]): Promise<ReadonlySet<LayoutID>> {
    const readable = new Set(this.#readableIds());
    const spaceOf = (layout: Layout) =>
      layoutIsShared(layout) ? layout.organizationId : this.#session.personal?.id;
    const removed = new Set<LayoutID>();
    for (const [organizationId, layouts] of Map.groupBy(missing, spaceOf)) {
      // Without access, or on a server that doesn't record deletions, missing means removed.
      const deleted =
        this.historyDays != undefined && organizationId != undefined && readable.has(organizationId)
          ? new Set((await this.#listDeleted(organizationId)).map(({ id }) => id))
          : undefined;
      for (const { id } of layouts) {
        if (!deleted || deleted.has(id)) {
          removed.add(id);
        }
      }
    }
    return removed;
  }

  /** Deleted layouts the user can restore, latest first. */
  public async getDeletedLayouts(): Promise<DeletedLayout[]> {
    const { personal } = this.#session;
    const spaces = [
      ...(personal && this.personalLayouts === "write"
        ? [{ id: personal.id, name: undefined }]
        : []),
      ...this.organizations()
        .filter(({ id }) => this.canWrite(id))
        .map(({ id, displayName }) => ({ id, name: displayName })),
    ];
    const perSpace = await Promise.all(
      spaces.map(async ({ id: organizationId, name: organizationName }) =>
        (await this.#listDeleted(organizationId)).flatMap(
          ({ id, lastVersion, deletedAt, deletedBy }) =>
            lastVersion
              ? {
                  id: id as LayoutID,
                  organizationId,
                  organizationName,
                  name: cleanText(lastVersion.displayName, 200),
                  deletedAt: deletedAt as ISO8601Timestamp,
                  deletedBy: cleanText(deletedBy.displayName, 200),
                  versionId: lastVersion.id,
                }
              : [],
        ),
      ),
    );
    return perSpace.flat().sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
  }

  /** Puts a deleted layout back on the server; the next sync brings it to every device. */
  public async restoreDeletedLayout({
    id,
    organizationId,
    versionId,
  }: DeletedLayout): Promise<void> {
    const { displayName, data: content } = await this.#getVersion(organizationId, id, versionId);
    const { data, error, response } = await this.#client.POST(
      "/v1/organizations/{organizationId}/layouts",
      { params: { path: { organizationId } }, body: { id, displayName, data: content } },
    );
    if (data) {
      this.#remember(data);
      return;
    }
    if (response.status !== 409 || !("current" in error)) {
      throw new OrganizationApiError(response, error);
    }
    // Already back: fine if it is this version, e.g. restored on another device.
    this.#remember(error.current);
    if (
      !isSameName(displayName, error.current.displayName) ||
      !isSameData(content, error.current.data)
    ) {
      throw new Error(
        `“${cleanText(displayName, 200)}” was already restored and changed since. It was left as it is.`,
      );
    }
  }

  /**
   * Erases a deleted layout with all its older versions from the server. Resolves with false if it
   * isn't deleted anymore, or was deleted again since: then nothing was erased.
   */
  public async eraseDeletedLayout({
    id,
    organizationId,
    versionId,
  }: DeletedLayout): Promise<boolean> {
    const { error, response } = await this.#client.DELETE(
      "/v1/organizations/{organizationId}/deleted-layouts/{layoutId}",
      {
        params: {
          path: { organizationId, layoutId: id },
          header: { "If-Match": `"${versionId}"` },
        },
      },
    );
    if (response.status === 404 || response.status === 412) {
      return false;
    }
    if (!response.ok) {
      throw new OrganizationApiError(response, error);
    }
    return true;
  }

  /** Erases an older version of a layout from the server. */
  public async eraseLayoutVersion(id: LayoutID, versionId: string): Promise<void> {
    const organizationId = await this.#requireOrganization(id);
    const { error, response } = await this.#client.DELETE(
      "/v1/organizations/{organizationId}/layouts/{layoutId}/versions/{versionId}",
      { params: { path: { organizationId, layoutId: id, versionId } } },
    );
    if (response.ok) {
      return;
    }
    // 404: already gone, or no access anymore. Then the list can't be read either.
    if (
      response.status !== 404 ||
      (await this.getLayoutVersions(id)).some((version) => version.id === versionId)
    ) {
      throw new OrganizationApiError(response, error);
    }
  }

  /** Older versions of a layout, newest first. */
  public async getLayoutVersions(id: LayoutID): Promise<LayoutVersion[]> {
    const organizationId = await this.#requireOrganization(id);
    const { data, error, response } = await this.#client.GET(
      "/v1/organizations/{organizationId}/layouts/{layoutId}/versions",
      { params: { path: { organizationId, layoutId: id } } },
    );
    if (!data) {
      throw new OrganizationApiError(response, error);
    }
    return data.items.map((version) => ({
      id: version.id,
      name: cleanText(version.displayName, 200),
      savedAt: version.savedAt as ISO8601Timestamp,
      savedBy: cleanText(version.savedBy.displayName, 200),
    }));
  }

  public async getLayoutVersion(
    id: LayoutID,
    versionId: string,
  ): Promise<Pick<RemoteLayout, "data" | "untrusted">> {
    const version = await this.#getVersion(await this.#requireOrganization(id), id, versionId);
    return toCurrentData(version.data);
  }

  public async getLayouts(): Promise<readonly RemoteLayout[]> {
    return await this.#layoutsOf(this.organizations().map((org) => org.id));
  }

  public async getPersonalLayouts(): Promise<readonly RemoteLayout[]> {
    return this.#session.personal ? await this.#layoutsOf([this.#session.personal.id]) : [];
  }

  async #layoutsOf(organizationIds: readonly string[]): Promise<readonly RemoteLayout[]> {
    const perOrganization = await Promise.all(
      organizationIds.map(async (organizationId) => {
        const summaries = await this.#listLayouts(organizationId);
        return await Promise.all(summaries.map(async (summary) => await this.#full(summary)));
      }),
    );
    // The sync deletes local copies of layouts missing from this list, so it must be complete:
    // any layout that can't be loaded fails the whole sync instead of being left out.
    return perOrganization.flat().map((layout) => {
      try {
        return this.#toRemote(layout);
      } catch (error) {
        throw new Error(
          `Layout "${cleanText(layout.displayName, 200)}" from the server is invalid: ${String(error)}`,
        );
      }
    });
  }

  public async getLayout(id: LayoutID): Promise<RemoteLayout | undefined> {
    const layout = await this.#fetch(id);
    return layout ? this.#toRemote(layout) : undefined;
  }

  public async saveNewLayout(params: SaveNewLayoutParams): Promise<RemoteLayout> {
    const organizationId = layoutPermissionIsShared(params.permission)
      ? params.organizationId
      : this.#session.personal?.id;
    if (organizationId == undefined) {
      throw new Error("Choose an organization to save the layout in");
    }
    const { data, error, response } = await this.#client.POST(
      "/v1/organizations/{organizationId}/layouts",
      {
        params: { path: { organizationId } },
        body: {
          id: params.id,
          displayName: params.name,
          data: encodeLayoutTrust(params.data, params),
        },
      },
    );
    if (data) {
      return this.#toRemote(this.#remember(data));
    }
    // A retried create that already succeeded: the existing layout is ours. A personal layout may
    // have changed since on either side; then it stays pending and the next sync compares both.
    if (
      response.status === 409 &&
      "current" in error &&
      error.current.createdBy.id === this.#session.user.id &&
      (layoutPermissionIsShared(params.permission) ||
        (isSameName(params.name, error.current.displayName) &&
          isSameData(encodeLayoutTrust(params.data, params), error.current.data)))
    ) {
      return this.#toRemote(this.#remember(error.current));
    }
    throw new OrganizationApiError(response, error);
  }

  public async updateLayout(params: UpdateLayoutRequest): Promise<UpdateLayoutResponse> {
    const known = await this.#known(params.externalId);
    if (!known || (params.ifSavedAt != undefined && known.updatedAt !== params.ifSavedAt)) {
      return { status: "conflict" };
    }
    const { data, error, response } = await this.#withOwnRetry(
      known,
      { retry: params.ifSavedAt == undefined },
      async (layout) =>
        await this.#client.PUT("/v1/organizations/{organizationId}/layouts/{layoutId}", {
          params: {
            path: { organizationId: layout.organizationId, layoutId: layout.id },
            header: { "If-Match": revisionETag(layout.revision) },
          },
          // Full replacement: unchanged fields are resent from the last known version.
          body: {
            displayName: params.name ?? layout.displayName,
            data: {
              ...(params.data ?? layout.data),
              ...((params.untrusted ?? layout.data.untrusted === true) && { untrusted: true }),
            },
          },
        }),
    );
    if (data) {
      return {
        status: "success",
        newLayout: this.#toRemote(this.#remember(data)),
      };
    }
    if (response.status === 412) {
      if ("current" in error) {
        this.#remember(error.current);
      }
      return { status: "conflict" };
    }
    throw new OrganizationApiError(response, error);
  }

  public async deleteLayout(
    id: string,
    { ifSavedAt }: { ifSavedAt?: ISO8601Timestamp } = {},
  ): Promise<boolean> {
    const known = await this.#known(id);
    if (!known) {
      return false;
    }
    if (ifSavedAt != undefined && known.updatedAt !== ifSavedAt) {
      throw new Error("The layout was changed on another device");
    }
    const { error, response } = await this.#withOwnRetry(
      known,
      { retry: ifSavedAt == undefined },
      async (layout) =>
        await this.#client.DELETE("/v1/organizations/{organizationId}/layouts/{layoutId}", {
          params: {
            path: { organizationId: layout.organizationId, layoutId: id },
            header: { "If-Match": revisionETag(layout.revision) },
          },
        }),
    );
    if (response.status === 404) {
      this.#forget(id);
      return false;
    }
    if (!response.ok) {
      throw new OrganizationApiError(response, error);
    }
    this.#forget(id);
    return true;
  }

  public async getFavoriteLayoutIds(): Promise<readonly string[]> {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const { data, error, response } = await this.#client.GET("/v1/me/favorite-layouts", {
        params: { query: { cursor } },
      });
      if (!data) {
        throw new OrganizationApiError(response, error);
      }
      for (const favorite of data.items) {
        this.#organizationOf.set(favorite.layoutId, favorite.organizationId);
        ids.push(favorite.layoutId);
      }
      cursor = data.nextCursor ?? undefined;
    } while (cursor != undefined);
    return ids;
  }

  public async addFavoriteLayout(externalId: string): Promise<void> {
    await this.#setFavorite(externalId, { favorite: true });
  }

  public async removeFavoriteLayout(externalId: string): Promise<void> {
    await this.#setFavorite(externalId, { favorite: false });
  }

  async #setFavorite(layoutId: string, { favorite }: { favorite: boolean }): Promise<void> {
    const organizationId = this.#organizationOf.get(layoutId);
    if (organizationId == undefined) {
      throw new Error(`Unknown layout ${layoutId}`);
    }
    const options = { params: { path: { organizationId, layoutId } } };
    const path = "/v1/me/favorite-layouts/{organizationId}/{layoutId}";
    const { error, response } = favorite
      ? await this.#client.PUT(path, options)
      : await this.#client.DELETE(path, options);
    if (!response.ok) {
      throw new OrganizationApiError(response, error);
    }
  }

  async #requireOrganization(layoutId: LayoutID): Promise<string> {
    const known = await this.#known(layoutId);
    if (!known) {
      throw new Error("The layout is not on the server");
    }
    return known.organizationId;
  }

  async #getVersion(
    organizationId: string,
    layoutId: LayoutID,
    versionId: string,
  ): Promise<Schemas["LayoutVersion"]> {
    const { data, error, response } = await this.#client.GET(
      "/v1/organizations/{organizationId}/layouts/{layoutId}/versions/{versionId}",
      { params: { path: { organizationId, layoutId, versionId } } },
    );
    if (!data) {
      throw new OrganizationApiError(response, error);
    }
    return data;
  }

  async #listDeleted(organizationId: string): Promise<Schemas["DeletedLayout"][]> {
    const items: Schemas["DeletedLayout"][] = [];
    let cursor: string | undefined;
    do {
      const { data, error, response } = await this.#client.GET(
        "/v1/organizations/{organizationId}/deleted-layouts",
        { params: { path: { organizationId }, query: { cursor, limit: 200 } } },
      );
      if (!data) {
        throw new OrganizationApiError(response, error);
      }
      pushAll(items, data.items);
      cursor = data.nextCursor ?? undefined;
    } while (cursor != undefined);
    return items;
  }

  /** All summaries of one organization; reuses the previous result when the list is unchanged. */
  async #listLayouts(organizationId: string): Promise<LayoutSummary[]> {
    const previous = this.#lists.get(organizationId);
    const items: LayoutSummary[] = [];
    let etag: string | undefined;
    let cursor: string | undefined;
    do {
      const { data, error, response } = await this.#client.GET(
        "/v1/organizations/{organizationId}/layouts",
        {
          params: {
            path: { organizationId },
            query: { cursor },
            header:
              cursor == undefined && previous ? { "If-None-Match": previous.etag } : undefined,
          },
        },
      );
      if (response.status === 304 && previous) {
        return previous.items;
      }
      if (!data) {
        throw new OrganizationApiError(response, error);
      }
      etag ??= response.headers.get("ETag") ?? undefined;
      pushAll(items, data.items);
      cursor = data.nextCursor ?? undefined;
    } while (cursor != undefined);

    if (etag != undefined) {
      this.#lists.set(organizationId, { etag, items });
    }
    return items;
  }

  /** The full layout for a summary, fetched only if its revision changed. */
  async #full(summary: LayoutSummary): Promise<ApiLayout> {
    const cached = this.#layouts.get(summary.id);
    if (cached?.revision === summary.revision) {
      return cached;
    }
    const { data, error, response } = await this.#client.GET(
      "/v1/organizations/{organizationId}/layouts/{layoutId}",
      {
        params: {
          path: {
            organizationId: summary.organizationId,
            layoutId: summary.id,
          },
        },
      },
    );
    if (!data) {
      throw new OrganizationApiError(response, error);
    }
    return this.#remember(data);
  }

  /**
   * The last seen version of a layout, fetched if this tab hasn't seen it: only one tab syncs, so
   * the others learn of layouts from the shared local storage, not from this class.
   */
  async #known(id: string): Promise<ApiLayout | undefined> {
    return this.#layouts.get(id) ?? (await this.#fetch(id));
  }

  /** The current version of a layout, from its organization or, if unknown, from each one. */
  async #fetch(id: string): Promise<ApiLayout | undefined> {
    const knownOrganization = this.#organizationOf.get(id);
    const organizationIds =
      knownOrganization != undefined ? [knownOrganization] : this.#readableIds();
    for (const organizationId of organizationIds) {
      const { data, error, response } = await this.#client.GET(
        "/v1/organizations/{organizationId}/layouts/{layoutId}",
        { params: { path: { organizationId, layoutId: id } } },
      );
      if (data) {
        return this.#remember(data);
      }
      if (response.status !== 404) {
        throw new OrganizationApiError(response, error);
      }
    }
    return undefined;
  }

  /**
   * Sends a conditional request against `known`. A 412 whose current version was written by this
   * user (our own earlier write) is retried once against that version, unless `retry` is off.
   */
  async #withOwnRetry<
    R extends { response: Response; error?: Partial<Schemas["LayoutConflictProblem"]> },
  >(
    known: ApiLayout,
    { retry }: { retry: boolean },
    send: (layout: ApiLayout) => Promise<R>,
  ): Promise<R> {
    const first = await send(known);
    const current = first.response.status === 412 ? first.error?.current : undefined;
    if (current == undefined) {
      return first;
    }
    this.#remember(current);
    return retry && this.#isOwnChange(current) ? await send(current) : first;
  }

  /**
   * Whether the newer revision a write was rejected for is the user's own (e.g. saved from another
   * tab, whose revision this tab didn't see). Then the write goes ahead on top of it; a change by
   * someone else stays a conflict.
   */
  #isOwnChange(current: ApiLayout): boolean {
    return current.updatedBy.id === this.#session.user.id;
  }

  #remember(layout: ApiLayout): ApiLayout {
    this.#layouts.set(layout.id, layout);
    this.#organizationOf.set(layout.id, layout.organizationId);
    return layout;
  }

  #forget(id: string): void {
    this.#layouts.delete(id);
  }

  /** Every id to list layouts of: the readable organizations and the personal space. */
  #readableIds(): string[] {
    const ids = this.organizations().map((org) => org.id);
    return this.personalLayouts != undefined && this.#session.personal
      ? [...ids, this.#session.personal.id]
      : ids;
  }

  /** Throws if the layout data is not a valid Digitalis layout. */
  #toRemote(layout: ApiLayout): RemoteLayout {
    const isPersonal = layout.organizationId === this.#session.personal?.id;
    const sharedPermission = this.canWrite(layout.organizationId) ? "ORG_WRITE" : "ORG_READ";
    return {
      id: layout.id as LayoutID,
      externalId: layout.id,
      ...(!isPersonal && { organizationId: layout.organizationId }),
      name: cleanText(layout.displayName, 200),
      ...toCurrentData(layout.data),
      permission: isPersonal ? "CREATOR_WRITE" : sharedPermission,
      savedAt: layout.updatedAt as ISO8601Timestamp,
    };
  }
}
