// SPDX-License-Identifier: MPL-2.0

import { Button } from "@mui/material";
import { closeSnackbar, enqueueSnackbar } from "notistack";

import { promiseTimeout } from "@digitalis/den/async";
import { HANDLE_TIMEOUT_MS } from "@digitalis/suite-base/components/Catalog/indexFolder";

/** Whether the browser still lets the app read these files without asking; URLs need nothing. */
export async function canReadHandles(
  handles: readonly (FileSystemFileHandle | string)[],
): Promise<boolean> {
  const permissions = await Promise.all(
    handles.map(async (h) =>
      typeof h === "string"
        ? "granted"
        : // A dead handle can hang: ask with a click, which relinks or says why it can't
          await promiseTimeout(h.queryPermission({ mode: "read" }), HANDLE_TIMEOUT_MS).catch(
            () => "prompt",
          ),
    ),
  );
  return permissions.every((p) => p === "granted");
}

/** Reading a file again needs a user gesture, so ask with a button that reopens it. */
export function offerReopen(title: string, reopen: () => void): void {
  enqueueSnackbar(`Reopen ${title}?`, {
    variant: "info",
    persist: true,
    action: (key) => (
      <Button
        color="inherit"
        onClick={() => {
          closeSnackbar(key);
          reopen();
        }}
      >
        Reopen
      </Button>
    ),
  });
}
