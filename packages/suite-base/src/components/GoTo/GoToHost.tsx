// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { PLAYBACK_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import type { Player } from "@digitalis/suite-base/players/types";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { shortcutKeyHandlers, shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { toError } from "@digitalis/suite-base/util/toError";

import { useGoToStore } from "./store";

// Outside the startup bundle
const loadBox = async () => (await import("./GoToBox")).GoToBox;
type Box = Awaited<ReturnType<typeof loadBox>>;

export type GoToProps = {
  play: Player["playUntil"];
  pause: NonNullable<Player["pausePlayback"]>;
  seek: NonNullable<Player["seekPlayback"]>;
};

/** Mounts the shortcut and command of the "Go to" box, for data that can be sought in. */
export function GoToHost(props: GoToProps): React.JSX.Element {
  const { t } = useTranslation("goTo");
  const { t: tCommands } = useTranslation("commandPalette");
  const isOpen = useGoToStore((state) => state.isOpen);
  const show = useGoToStore((state) => state.show);
  const hide = useGoToStore((state) => state.hide);

  const keyDownHandlers = useMemo(
    () =>
      shortcutKeyHandlers(PLAYBACK_SHORTCUTS, {
        "playback.goTo": (event) => {
          // The open box takes it for its next match. Not behind a dialog
          if (
            useGoToStore.getState().isOpen ||
            (event.target instanceof Element && event.target.closest(".ui-Modal"))
          ) {
            return false;
          }
          show();
          return true;
        },
      }),
    [show],
  );
  useContributeCommands(() => [
    {
      id: "playback.go-to",
      title: t("command"),
      group: tCommands("groupPlayback"),
      keywords: ["find", "search", "jump", "seek", "condition", "message path"],
      shortcut: shortcutLabel(PLAYBACK_SHORTCUTS, "playback.goTo"),
      run: () => {
        show();
      },
    },
  ]);

  // Loaded when idle and without React.lazy, so that no typed keys are lost (see CommandPaletteHost)
  const [GoToBox, setGoToBox] = useState<Box>();
  useEffect(() => {
    const preload = () => {
      loadBox().then(
        (box) => {
          setGoToBox(() => box);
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
    if (!isOpen || GoToBox) {
      return;
    }
    loadBox().then(
      (box) => {
        setGoToBox(() => box);
      },
      (error: unknown) => {
        hide();
        showToast(toError(error).message, { variant: "error" });
      },
    );
  }, [GoToBox, hide, isOpen]);
  // It is about the data that is open
  useEffect(() => hide, [hide]);

  return (
    <>
      <KeyListener global keyDownHandlers={keyDownHandlers} />
      {isOpen && GoToBox && <GoToBox {...props} />}
    </>
  );
}
