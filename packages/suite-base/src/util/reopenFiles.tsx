// SPDX-License-Identifier: MPL-2.0

import { t } from "i18next";

import { promiseTimeout } from "@digitalis/den/async";
import { HANDLE_TIMEOUT_MS } from "@digitalis/suite-base/components/Catalog/indexFolder";
import { Button, IconButton } from "@digitalis/suite-base/ui";
import { closeToast, showToast } from "@digitalis/suite-base/ui/toast";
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

/** Toast that offers the file open before a reload; opening any source removes it. */
export const REOPEN_LAST_FILE_KEY = "reopen-last-file";

/** Toast that stays until the user takes the offer or dismisses it. */
export function offer(message: string, button: string, onAccept: () => void, key?: string): void {
  showToast(message, {
    key,
    variant: "info",
    persist: true,
    action: (id) => (
      <>
        <Button
          color="inherit"
          onClick={() => {
            closeToast(id);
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
            closeToast(id);
          }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </>
    ),
  });
}

/** Reading a file again needs a user gesture, so ask with a button that reopens it. */
export function offerReopen(title: string, reopen: () => void, key?: string): void {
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
