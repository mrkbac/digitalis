// SPDX-License-Identifier: MPL-2.0

import { t } from "i18next";
import { closeSnackbar, enqueueSnackbar, SnackbarKey } from "notistack";

import { promiseTimeout } from "@digitalis/den/async";
import { HANDLE_TIMEOUT_MS } from "@digitalis/suite-base/components/Catalog/indexFolder";
import { Button, IconButton } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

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

/** Snackbar that offers the file open before a reload; opening any source removes it. */
export const REOPEN_LAST_FILE_KEY = "reopen-last-file";

function offer(message: string, button: string, onAccept: () => void, key?: SnackbarKey): void {
  enqueueSnackbar(message, {
    key,
    variant: "info",
    persist: true,
    action: (id) => (
      <>
        <Button
          color="inherit"
          onClick={() => {
            closeSnackbar(id);
            onAccept();
          }}
        >
          {button}
        </Button>
        <IconButton
          size="small"
          color="inherit"
          aria-label={t("openDialog:dismiss")}
          onClick={() => {
            closeSnackbar(id);
          }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </>
    ),
  });
}

/** Reading a file again needs a user gesture, so ask with a button that reopens it. */
export function offerReopen(title: string, reopen: () => void, key?: SnackbarKey): void {
  offer(`Reopen ${title}?`, "Reopen", reopen, key);
}

/** Without a file handle the app can't read the file again: ask the user to pick it. */
export function offerPickAgain(title: string, pick: () => void): void {
  offer(
    t("openDialog:pickAgain", { title }),
    t("openDialog:chooseFile"),
    pick,
    REOPEN_LAST_FILE_KEY,
  );
}
