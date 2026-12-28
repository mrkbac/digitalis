// SPDX-License-Identifier: MPL-2.0

import { Suspense, lazy, useEffect, useMemo } from "react";
import { create } from "zustand";

import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";

// Outside the startup bundle, but loaded as soon as the app is idle, so it opens at once
const loadPalette = async () => ({ default: (await import("./CommandPalette")).CommandPalette });
const CommandPalette = lazy(loadPalette);

/** Whether the palette is open, so menus can open it too. */
export const useCommandPaletteStore = create<{
  open: boolean;
  show: () => void;
  hide: () => void;
  toggle: () => void;
}>()((set) => ({
  open: false,
  show: () => {
    set({ open: true });
  },
  hide: () => {
    set({ open: false });
  },
  toggle: () => {
    set((state) => ({ open: !state.open }));
  },
}));

/** Mounts the Cmd/Ctrl+K shortcut; the palette itself only renders while open. */
export function CommandPaletteHost(): React.JSX.Element {
  const open = useCommandPaletteStore((state) => state.open);
  const toggle = useCommandPaletteStore((state) => state.toggle);
  const close = useCommandPaletteStore((state) => state.hide);
  // Here, not in the palette, which closes before a command runs
  const [confirm, confirmModal] = useConfirm();
  const keyDownHandlers = useMemo(
    () => shortcutKeyHandlers(APP_SHORTCUTS, { "app.commandPalette": toggle }),
    [toggle],
  );
  useEffect(() => {
    const preload = () => {
      // Opening it tries again, and reports a failure
      loadPalette().catch(() => {});
    };
    // Safari has no requestIdleCallback
    if (typeof requestIdleCallback === "function") {
      const handle = requestIdleCallback(preload, { timeout: 5000 });
      return () => {
        cancelIdleCallback(handle);
      };
    }
    const handle = setTimeout(preload, 1000);
    return () => {
      clearTimeout(handle);
    };
  }, []);
  return (
    <>
      <KeyListener global keyDownHandlers={keyDownHandlers} />
      {confirmModal}
      {open && (
        <Suspense>
          <CommandPalette onClose={close} confirm={confirm} />
        </Suspense>
      )}
    </>
  );
}
