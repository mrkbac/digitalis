// SPDX-License-Identifier: MPL-2.0

import MuiDialog, { DialogProps } from "@mui/material/Dialog";
import MuiDrawer, { DrawerProps } from "@mui/material/Drawer";
import MuiMenu, { MenuProps } from "@mui/material/Menu";
import MuiPopover, { PopoverProps } from "@mui/material/Popover";
import MuiSelect, { SelectProps } from "@mui/material/Select";
import { useState } from "react";

import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";

type CloseReason = "backdropClick" | "escapeKeyDown";

/**
 * Back closes a modal (dialog, menu, popover, temporary drawer) in a narrow window, as Escape
 * does: without it, Back would act on the page behind it (e.g. swap the workspace for the Open
 * screen) and leave the modal open.
 */
export function useBackClosesModal({
  open,
  onClose,
}: {
  open?: boolean;
  onClose?: (event: object, reason: CloseReason) => void;
}): void {
  useBackCloses({
    // A modal without onClose wants an explicit answer; Back then acts on the page behind it.
    open: open === true && onClose != undefined,
    onClose: () => {
      onClose?.({}, "escapeKeyDown");
    },
  });
}

/**
 * `open`/`onOpen`/`onClose` for a MUI Autocomplete or a select TextField's `slotProps.select`: Back
 * closes its list in a narrow window, not the dialog around it.
 */
export function useBackClosesSelect(): { open: boolean; onOpen: () => void; onClose: () => void } {
  const [open, setOpen] = useState(false);
  const onClose = () => {
    setOpen(false);
  };
  useBackCloses({ open, onClose });
  return {
    open,
    onOpen: () => {
      setOpen(true);
    },
    onClose,
  };
}

/** MUI's Select, whose menu Back closes in a narrow window. */
export function Select<Value>(props: SelectProps<Value>): React.JSX.Element {
  return <MuiSelect {...useBackClosesSelect()} {...props} />;
}

/** MUI's Dialog, which Back closes in a narrow window. */
export function Dialog(props: DialogProps): React.JSX.Element {
  useBackClosesModal(props);
  return <MuiDialog {...props} />;
}

/** MUI's Menu, which Back closes in a narrow window. */
export function Menu(props: MenuProps): React.JSX.Element {
  useBackClosesModal(props);
  return <MuiMenu {...props} />;
}

/** MUI's Popover, which Back closes in a narrow window. */
export function Popover(props: PopoverProps): React.JSX.Element {
  useBackClosesModal(props);
  return <MuiPopover {...props} />;
}

/** MUI's Drawer, which Back closes in a narrow window while it is a temporary (modal) drawer. */
export function Drawer(props: DrawerProps): React.JSX.Element {
  const { variant = "temporary", open, onClose } = props;
  useBackClosesModal({ open: variant === "temporary" && open === true, onClose });
  return <MuiDrawer {...props} />;
}
