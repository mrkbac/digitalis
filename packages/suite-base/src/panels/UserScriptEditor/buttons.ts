// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import {
  AddIcon,
  BackIcon,
  DeleteIcon,
  EditIcon,
  ExpandMoreIcon,
  ToolboxIcon,
} from "@digitalis/theme/src/icons";

export const USER_SCRIPTS_BUTTONS = {
  goBack: { id: "userScriptsGoBack", icon: BackIcon, placement: "toolbar" },
  scripts: { id: "userScriptsScripts", icon: ExpandMoreIcon, placement: "inline" },
  rename: { id: "userScriptsRename", icon: EditIcon, placement: "inline" },
  delete: { id: "userScriptsDelete", icon: DeleteIcon, placement: "inline" },
  helperFiles: { id: "userScriptsHelperFiles", icon: ToolboxIcon, placement: "inline" },
  newScript: {
    id: "userScriptsNewScript",
    icon: AddIcon,
    placement: "toolbar",
    keywords: ["template"],
  },
} as const satisfies Record<string, PanelButton>;
