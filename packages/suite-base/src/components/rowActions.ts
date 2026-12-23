// SPDX-License-Identifier: MPL-2.0

import { CSSObject } from "tss-react";

/**
 * Style of a row whose actions (`selector`) show while it is pointed at or focused. They stay
 * reachable with Tab, and always show on a touch screen, where nothing hovers.
 */
export function rowActionsOnHover(selector: string): CSSObject {
  return {
    "@media (hover: hover)": {
      [`&:not(:hover, :focus-within) ${selector}`]: { opacity: 0 },
    },
  };
}
