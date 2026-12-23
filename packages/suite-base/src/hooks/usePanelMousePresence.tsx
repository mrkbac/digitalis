// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useMediaQuery } from "@mui/material";
import { RefObject, useCallback, useEffect, useState } from "react";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";

/**
 * Tracks the presence of the mouse in the parent panel.
 *
 * @param ref The element to hide and show on panel hove
 * @returns True if the mouse is currently within the parent panel, and always on a touch screen, where
 * nothing hovers.
 */
export function usePanelMousePresence(ref: RefObject<HTMLElement | null>): boolean {
  const canHover = useMediaQuery("(hover: hover)", { noSsr: true, defaultMatches: true });
  const [present, setPresent] = useState(false);

  const listener = useCallback(
    (ev: MouseEvent) => {
      if (!ref.current) {
        return;
      }

      if (ev.type === "mouseenter") {
        setPresent(true);
      } else {
        setPresent(false);
      }
    },
    [ref],
  );

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const parent: HTMLElement | null = element.closest(`.${PANEL_ROOT_CLASS_NAME}`);
    parent?.addEventListener("mouseenter", listener);
    parent?.addEventListener("mouseleave", listener);

    return () => {
      parent?.removeEventListener("mouseenter", listener);
      parent?.removeEventListener("mouseleave", listener);
    };
  }, [ref, listener]);

  return present || !canHover;
}
