// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";

import { useBackCloses } from "@digitalis/suite-base/hooks/useNarrowWindow";
/* eslint-disable no-restricted-imports -- the wrappers themselves */
import {
  type CloseReason,
  Dialog as UiDialog,
  DialogProps,
  Drawer as UiDrawer,
  DrawerProps,
  Menu as UiMenu,
  MenuProps,
  Popover as UiPopover,
  PopoverProps,
  Select as UiSelect,
  type SelectProps,
} from "@digitalis/suite-base/ui";
/* eslint-enable no-restricted-imports */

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
 * `open`/`onOpen`/`onClose` for an Autocomplete or a select TextField's `slotProps.select`: Back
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

/** A Select whose list Back closes in a narrow window. */
export function Select<T>(props: SelectProps<T>): React.JSX.Element {
  return <UiSelect {...useBackClosesSelect()} {...props} />;
}

/** A Dialog that Back closes in a narrow window. */
export function Dialog(props: DialogProps): React.JSX.Element {
  useBackClosesModal(props);
  return <UiDialog {...props} />;
}

/** A Menu that Back closes in a narrow window. */
export function Menu(props: MenuProps): React.JSX.Element {
  useBackClosesModal(props);
  return <UiMenu {...props} />;
}

/** A Popover that Back closes in a narrow window. */
export function Popover(props: PopoverProps): React.JSX.Element {
  useBackClosesModal(props);
  return <UiPopover {...props} />;
}

/** A Drawer that Back closes in a narrow window. */
export function Drawer(props: DrawerProps): React.JSX.Element {
  useBackClosesModal(props);
  return <UiDrawer {...props} />;
}
