// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import {
  BackIcon,
  CloseIcon,
  DeleteIcon,
  DocumentIcon,
  EditIcon,
  SparklesIcon,
  ToolboxIcon,
} from "@digitalis/theme/src/icons";

export const USER_SCRIPTS_BUTTONS = {
  scripts: { id: "userScriptsScripts", icon: DocumentIcon, placement: "inline" },
  utilities: {
    id: "userScriptsUtilities",
    icon: ToolboxIcon,
    placement: "inline",
  },
  templates: {
    id: "userScriptsTemplates",
    icon: SparklesIcon,
    placement: "inline",
  },
  collapseSidebar: { id: "userScriptsCollapseSidebar", icon: CloseIcon, placement: "inline" },
  rename: { id: "userScriptsRename", icon: EditIcon, placement: "inline" },
  delete: { id: "userScriptsDelete", icon: DeleteIcon, placement: "inline" },
  goBack: { id: "userScriptsGoBack", icon: BackIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
