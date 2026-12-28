// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";
import { toError } from "@digitalis/suite-base/util/toError";

// Outside the startup bundle, but loaded as soon as the app is idle, so it opens at once
const loadPalette = async () => (await import("./CommandPalette")).CommandPalette;
type Palette = Awaited<ReturnType<typeof loadPalette>>;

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
  // Not React.lazy: it suspends the first time even when loaded, which loses the first keys typed
  const [CommandPalette, setCommandPalette] = useState<Palette>();
  useEffect(() => {
    const preload = () => {
      loadPalette().then(
        (palette) => {
          setCommandPalette(() => palette);
        },
        // Opening it tries again, and reports a failure
        () => {},
      );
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
  useEffect(() => {
    if (!open || CommandPalette) {
      return;
    }
    loadPalette().then(
      (palette) => {
        setCommandPalette(() => palette);
      },
      (error: unknown) => {
        close();
        showToast(toError(error).message, { variant: "error" });
      },
    );
  }, [CommandPalette, close, open]);
  return (
    <>
      <KeyListener global keyDownHandlers={keyDownHandlers} />
      {confirmModal}
      {open && CommandPalette && <CommandPalette onClose={close} confirm={confirm} />}
    </>
  );
}
