// SPDX-License-Identifier: MPL-2.0

import { Toast } from "@base-ui/react/toast";
import type { ReactNode } from "react";

export type ToastVariant = "default" | "error" | "success" | "warning" | "info";

export type ToastOptions = {
  /** Instead of the button that closes it. */
  action?: (key: string) => ReactNode;
  /** In milliseconds. */
  autoHideDuration?: number;
  /** To close it later, or to replace it. By default the message, so that none shows twice. */
  key?: string;
  /** Stays until it is closed. */
  persist?: boolean;
  variant?: ToastVariant;
};

export type ToastData = Pick<ToastOptions, "action">;

/** Drawn by `Toasts`. */
export const toastManager = Toast.createToastManager<ToastData>();

/** Shows a short message over the page, from anywhere. Returns its key. */
export function showToast(
  message: ReactNode,
  {
    action,
    autoHideDuration = 5000,
    key = typeof message === "string" ? message : undefined,
    persist = false,
    variant = "default",
  }: ToastOptions = {},
): string {
  return toastManager.add({
    id: key,
    description: message,
    type: variant,
    timeout: persist ? 0 : autoHideDuration,
    data: { action },
  });
}

export function closeToast(key: string): void {
  toastManager.close(key);
}
