// SPDX-License-Identifier: MPL-2.0

import { type PanelButton, RegexLabel } from "@digitalis/suite-base/components/PanelButton";
import {
  CameraIcon,
  CheckIcon,
  CloseIcon,
  CollapseAllIcon,
  DeleteIcon,
  DownloadIcon,
  ExpandAllIcon,
  ListIcon,
  RestoreIcon,
  TreeIcon,
} from "@digitalis/theme/src/icons";

import { PARAMETERS_SHORTCUT } from "./shortcuts";

export const PARAMETERS_BUTTONS = {
  regex: { id: "parametersRegex", icon: RegexLabel, placement: "inline" },
  flatList: { id: "parametersFlatList", icon: ListIcon, placement: "inline" },
  groupByNamespace: {
    id: "parametersGroupByNamespace",
    icon: TreeIcon,
    placement: "inline",
  },
  expandAll: { id: "parametersExpandAll", icon: ExpandAllIcon, placement: "inline" },
  collapseAll: { id: "parametersCollapseAll", icon: CollapseAllIcon, placement: "inline" },
  snapshots: {
    id: "parametersSnapshots",
    icon: CameraIcon,
    placement: "inline",
  },
  exportSnapshot: {
    id: "parametersExportSnapshot",
    icon: DownloadIcon,
    placement: "inline",
  },
  deleteSnapshot: {
    id: "parametersDeleteSnapshot",
    icon: DeleteIcon,
    placement: "inline",
  },
  stopComparing: { id: "parametersStopComparing", icon: CloseIcon, placement: "inline" },
  submitValue: {
    id: "parametersSubmitValue",
    icon: CheckIcon,
    placement: "inline",
    shortcut: PARAMETERS_SHORTCUT.submitValue,
  },
  resetValue: {
    id: "parametersResetValue",
    icon: CloseIcon,
    placement: "inline",
    shortcut: PARAMETERS_SHORTCUT.resetValue,
  },
  restoreValue: { id: "parametersRestoreValue", icon: RestoreIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
