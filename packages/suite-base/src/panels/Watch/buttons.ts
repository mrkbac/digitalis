// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import {
  AddIcon,
  AddToLibraryIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
} from "@digitalis/theme/src/icons";

export const WATCH_BUTTONS = {
  add: { id: "watchAdd", icon: AddIcon, placement: "inline" },
  copyValue: { id: "watchCopyValue", icon: CopyIcon, placement: "inline" },
  editPath: { id: "watchEditPath", icon: EditIcon, placement: "inline" },
  duplicate: { id: "watchDuplicate", icon: AddToLibraryIcon, placement: "inline" },
  remove: { id: "watchRemove", icon: DeleteIcon, placement: "inline" },
  addAsRow: { id: "watchAddAsRow", icon: AddIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
