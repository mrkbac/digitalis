// SPDX-License-Identifier: MPL-2.0

import { useMediaQuery } from "@mui/material";

/**
 * A phone: narrow in portrait, or short with a touch screen in landscape. Tablets and small
 * desktop windows keep the tiled layout.
 */
export const PHONE_MEDIA_QUERY =
  "(max-width: 599.95px), (pointer: coarse) and (max-height: 499.95px)";

/** Whether the app shows its phone UI: one panel at a time, sidebars as full-screen pages. */
export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_MEDIA_QUERY, { noSsr: true });
}
