// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import {
  ISO8601Timestamp,
  Layout,
  LayoutPermission,
} from "@digitalis/suite-base/services/ILayoutStorage";

/**
 * A panel layout stored on a remote server.
 */
export type RemoteLayout = {
  id: LayoutID;
  name: string;
  permission: LayoutPermission;
  untrusted?: true;
  data: LayoutData;
  savedAt: ISO8601Timestamp | undefined;
  externalId: string;
  /** Organization that owns this layout (organization API only). */
  organizationId?: string;
};
export type SaveNewLayoutParams = Pick<Layout, "id" | "name" | "permission" | "untrusted"> & {
  data: LayoutData;
  /** Organization to save a shared layout in. */
  organizationId?: string;
};

export type UpdateLayoutRequest = {
  id: LayoutID;
  /** Server-side id */
  externalId: string;
  name?: string;
  data?: LayoutData;
  permission?: LayoutPermission;
  untrusted?: true;
  savedAt: ISO8601Timestamp;
  /** Only update this version: any other one on the server is a conflict, even the user's own. */
  ifSavedAt?: ISO8601Timestamp;
};

export type UpdateLayoutResponse =
  | { status: "success"; newLayout: RemoteLayout }
  | { status: "conflict" };

export interface IRemoteLayoutStorage {
  /**
   * A namespace corresponding to the logged-in user. Used by the LayoutManager to organize cached
   * layouts on disk.
   */
  readonly workspace: string;

  /** What the user can do with personal layouts here. Undefined: they stay on this device. */
  readonly personalLayouts?: "read" | "write";

  /** Every shared layout. */
  getLayouts: () => Promise<readonly RemoteLayout[]>;

  /** Every layout in the user's personal space. Only called with `personalLayouts`. */
  getPersonalLayouts?: () => Promise<readonly RemoteLayout[]>;

  /**
   * Which of these layouts, missing from the server's lists, may be removed here too: they were
   * deleted, or the user lost access. The server lost the others. Without it, all may be removed.
   */
  findRemoved?: (missing: readonly Layout[]) => Promise<ReadonlySet<LayoutID>>;

  getLayout: (id: LayoutID) => Promise<RemoteLayout | undefined>;

  saveNewLayout: (params: SaveNewLayoutParams) => Promise<RemoteLayout>;

  updateLayout: (params: UpdateLayoutRequest) => Promise<UpdateLayoutResponse>;

  /**
   * Returns true if the layout existed and was deleted, false if the layout did not exist. With
   * `ifSavedAt`, rejects if the server has any other version.
   */
  deleteLayout: (id: string, options?: { ifSavedAt?: ISO8601Timestamp }) => Promise<boolean>;
}
