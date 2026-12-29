// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  ExtensionActionButtonProps,
  ExtensionActionsLabel,
  ExtensionOperationStatusLabel,
} from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { OperationStatus } from "@digitalis/suite-base/components/types";
import { Button } from "@digitalis/suite-base/ui";
import { canInstallExtension } from "@digitalis/suite-base/util/canInstallExtension";

/**
 * Install or uninstall button for an extension.
 * The install button only renders if the extension can be installed (has a foxe URL).
 */
export function ExtensionActionButton({
  extension,
  installed,
  onAction,
  isOperating,
  operationStatus,
  size = "small",
  variant = "contained",
}: Readonly<ExtensionActionButtonProps>): React.ReactElement | undefined {
  if (!installed && !canInstallExtension(extension)) {
    return undefined;
  }
  const label = installed ? ExtensionActionsLabel.UNINSTALL : ExtensionActionsLabel.INSTALL;
  const loadingLabel = installed
    ? ExtensionOperationStatusLabel.UNINSTALLING
    : ExtensionOperationStatusLabel.INSTALLING;
  return (
    <Button
      size={size}
      color={installed && variant === "contained" ? "inherit" : "primary"}
      variant={variant}
      onClick={async (event) => {
        event.stopPropagation();
        await onAction(extension);
      }}
      disabled={isOperating}
    >
      {isOperating && operationStatus !== OperationStatus.IDLE ? loadingLabel : label}
    </Button>
  );
}
