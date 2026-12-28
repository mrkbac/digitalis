// SPDX-License-Identifier: MPL-2.0

import { createContext } from "react";

/** Whether the list around an item has small text and little space. */
export const DenseContext = createContext(false);

/** What a MenuItem is a part of. Undefined in a MenuList. */
export const MenuKindContext = createContext<"menu" | "select" | undefined>(undefined);
