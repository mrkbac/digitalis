// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import { RemoteLayout } from "@digitalis/suite-base/services/IRemoteLayoutStorage";

import { isLayoutEqual } from "./isLayoutEqual";

export type PersonalSyncOperation =
  /** Take over the server's version. `local` is the copy it replaces, if there is one. */
  | { type: "pull"; local: Layout | undefined; remote: RemoteLayout }
  /** Upload a layout the server doesn't have, under `name`. */
  | { type: "create"; local: Layout; name: string }
  /** Upload a saved change on top of the version this device last saw. */
  | { type: "push"; local: Layout }
  /** Both sides changed: keep the server's version as a copy named `copyName`, then upload ours. */
  | { type: "keep-both"; local: Layout; remote: RemoteLayout; copyName: string }
  | { type: "delete-remote"; local: Layout }
  | { type: "delete-local"; local: Layout }
  /** `local` is only a duplicate of `remote`: use that one instead. */
  | { type: "replace"; local: Layout; remote: RemoteLayout };

const OTHER_DEVICE_SUFFIX = "(other device)";

/**
 * Decides how to bring the personal layouts of this device and the user's personal space together.
 * No change is ever dropped: when both sides changed a layout, both versions stay, and a change
 * (saved or not) wins over a deletion.
 */
export function planPersonalSync(
  localLayouts: readonly Layout[],
  remoteLayouts: readonly RemoteLayout[],
  access: "read" | "write",
): PersonalSyncOperation[] {
  const operations: PersonalSyncOperation[] = [];
  const unmatched = new Map<string, RemoteLayout>(
    remoteLayouts.map((remote) => [remote.id, remote]),
  );
  const names = new Set(remoteLayouts.map((remote) => remote.name));
  const uniqueName = (name: string) => {
    let unique = name;
    for (let n = 2; names.has(unique); n++) {
      unique = `${name} (${n})`;
    }
    names.add(unique);
    return unique;
  };

  for (const local of localLayouts) {
    const remote = unmatched.get(local.id);
    unmatched.delete(local.id);
    const operation = remote
      ? planExisting(local, remote, uniqueName)
      : planMissing(local, remoteLayouts, uniqueName);
    if (operation) {
      operations.push(operation);
    }
  }
  for (const remote of unmatched.values()) {
    operations.push({ type: "pull", local: undefined, remote });
  }

  return access === "write" ? operations : operations.filter(isLocalOnly);
}

/** Compares as JSON: that is how the server keeps it, without the undefined values a local copy has. */
function isSameData(local: LayoutData, remote: LayoutData): boolean {
  return _.isEqual(JSON.parse(JSON.stringify(local) ?? "null"), remote);
}

function isLocalOnly({ type, local }: PersonalSyncOperation): boolean {
  return (
    type === "delete-local" ||
    type === "replace" ||
    // A layout deleted here stays hidden: the deletion can't be sent.
    (type === "pull" && local?.syncInfo?.status !== "locally-deleted")
  );
}

function planExisting(
  local: Layout,
  remote: RemoteLayout,
  uniqueName: (name: string) => string,
): PersonalSyncOperation | undefined {
  const isChangedRemotely = local.syncInfo?.lastRemoteSavedAt !== remote.savedAt;
  switch (local.syncInfo?.status) {
    case "tracked":
      // Unsaved edits are based on the version here. Once saved they count as a change on both
      // sides, once reverted the server's version is taken over.
      return isChangedRemotely && local.working == undefined
        ? { type: "pull", local, remote }
        : undefined;
    case "locally-deleted":
      return isChangedRemotely ? { type: "pull", local, remote } : { type: "delete-remote", local };
    case "updated":
      if (!isChangedRemotely) {
        return { type: "push", local };
      }
      break;
    case undefined:
    case "new":
    case "remotely-deleted":
      break;
  }
  return local.name === remote.name && isSameData(local.baseline.data, remote.data)
    ? { type: "pull", local, remote }
    : {
        type: "keep-both",
        local,
        remote,
        copyName: uniqueName(`${remote.name} ${OTHER_DEVICE_SUFFIX}`),
      };
}

function planMissing(
  local: Layout,
  remoteLayouts: readonly RemoteLayout[],
  uniqueName: (name: string) => string,
): PersonalSyncOperation {
  switch (local.syncInfo?.status) {
    case "tracked":
      if (local.working == undefined) {
        return { type: "delete-local", local };
      }
      break;
    case "locally-deleted":
      return { type: "delete-local", local };
    case "remotely-deleted":
    case "updated":
    case undefined:
    case "new":
      break;
  }
  // Every new device starts with its own Default layout, and samples add the same ones everywhere.
  const isPristineDefault = isLayoutEqual(defaultLayout, local.baseline.data);
  const twin =
    local.working == undefined
      ? remoteLayouts.find(
          (remote) =>
            remote.name === local.name &&
            (isPristineDefault || isSameData(local.baseline.data, remote.data)),
        )
      : undefined;
  return twin
    ? { type: "replace", local, remote: twin }
    : { type: "create", local, name: uniqueName(local.name) };
}
