// SPDX-License-Identifier: MPL-2.0

import { Toast } from "@base-ui/react/toast";
import { useEffect } from "react";

import {
  CloseIcon,
  ErrorIcon,
  InfoIcon,
  SuccessIcon,
  WarningIcon,
} from "@digitalis/theme/src/icons";

import { IconButton } from "./Buttons";
import { type ToastData, toastManager } from "./toast";
import "./Toasts.css";

const ICONS: { [variant: string]: typeof InfoIcon } = {
  error: ErrorIcon,
  success: SuccessIcon,
  warning: WarningIcon,
};

/** An older one closes when another comes, so that many errors don't cover the page. */
const MAX_TOASTS = 5;

/** Where the messages of `showToast` appear. Once per page. */
export function Toasts(): React.JSX.Element {
  return (
    // Base UI's own limit only hides the older ones, and brings them back later
    <Toast.Provider toastManager={toastManager} limit={Infinity}>
      <Toast.Portal>
        <Toast.Viewport className="ui-Toasts">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts, close } = Toast.useToastManager<ToastData>();
  useEffect(() => {
    // The newest comes first
    const open = toasts.filter((toast) => toast.transitionStatus !== "ending");
    for (const toast of open.slice(MAX_TOASTS)) {
      close(toast.id);
    }
  }, [close, toasts]);
  return toasts.map((toast) => {
    const Icon = ICONS[toast.type ?? ""] ?? InfoIcon;
    return (
      <Toast.Root key={toast.id} toast={toast} swipeDirection="up" className="ui-Toast">
        <Icon fontSize="small" className={`ui-Toast-icon ui-Toast-${toast.type}`} />
        <Toast.Description render={<div />} className="ui-Toast-message" />
        {toast.data?.action?.(toast.id) ?? (
          <IconButton
            size="small"
            aria-label="Close"
            className="ui-Toast-close"
            onClick={() => {
              close(toast.id);
            }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Toast.Root>
    );
  });
}
