// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useTrimStoreApi } from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { PLAYBACK_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import MessagePathInput from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { useKeyboardInset } from "@digitalis/suite-base/panels/UserScriptEditor/useKeyboardInset";
import { Button, IconButton, Typography } from "@digitalis/suite-base/ui";
import { findShortcut, shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./GoToBox.module.css";
import type { GoToProps } from "./GoToHost";
import { useGoToStore } from "./store";
import { type GoToStatus, useGoTo } from "./useGoTo";

/** One line for a time or a message path, and the next and previous place where it matches. */
export function GoToBox(props: GoToProps): React.JSX.Element {
  const { t } = useTranslation("goTo");
  const { formatTime } = useAppTimeFormat();
  const text = useGoToStore((state) => state.text);
  const setText = useGoToStore((state) => state.setText);
  const request = useGoToStore((state) => state.request);
  const hide = useGoToStore((state) => state.hide);
  const { status, isTime, go, stop } = useGoTo(text, props);
  useBackCloses({ open: true, onClose: hide });

  const useTrimStore = useTrimStoreApi();
  const isNarrow = useNarrowWindow();
  const isCutShown = useTrimStore((state) => state.editing) && !isNarrow;
  const anchorRef = useRef<HTMLDivElement>(null);
  // The keyboard covers the bottom of the page, where the box is
  const keyboardInset = useKeyboardInset(anchorRef);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const input = boxRef.current?.querySelector("input");
    if (!input || !request) {
      return;
    }
    input.focus();
    const { start, end } = request.selection ?? { start: 0, end: request.text.length };
    input.setSelectionRange(start, end);
    // Again after the input got the text, which moves the cursor to its end, unless someone typed
    const frame = requestAnimationFrame(() => {
      if (input.value === request.text) {
        input.setSelectionRange(start, end);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [request]);

  const keyDownHandlers = useMemo(
    () =>
      shortcutKeyHandlers(PLAYBACK_SHORTCUTS, {
        "playback.goTo": () => {
          go("forward");
        },
        "playback.goToPrevious": () => {
          go("backward");
        },
      }),
    [go],
  );

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) {
      // Picked a completion
      return;
    }
    const input = event.target instanceof HTMLInputElement ? event.target : undefined;
    const shortcut = input ? findShortcut(PLAYBACK_SHORTCUTS, event.nativeEvent)?.id : undefined;
    if (event.key === "Escape") {
      if (!stop()) {
        hide();
      }
    } else if (shortcut === "playback.goTo" || shortcut === "playback.goToPrevious") {
      go(shortcut === "playback.goTo" ? "forward" : "backward");
    } else if (input && event.key === "Enter") {
      go(event.shiftKey ? "backward" : "forward");
      if (window.matchMedia("(pointer: coarse)").matches) {
        // The on-screen keyboard would cover what was found
        input.blur();
      }
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const isProblem = status.type === "problem" || status.type === "error";
  const nextTitle = t(isTime ? "go" : "next");
  return (
    <div ref={anchorRef} className={classes.anchor}>
      <div
        ref={boxRef}
        style={keyboardInset > 0 ? { bottom: keyboardInset + 8 } : undefined}
        role="search"
        aria-label={t("title")}
        className={cx(classes.box, isCutShown && classes.aboveCut)}
        data-testid="go-to"
        onKeyDown={onKeyDown}
      >
        <KeyListener global keyDownHandlers={keyDownHandlers} />
        <div className={classes.row}>
          <div className={classes.input}>
            <MessagePathInput
              path={text}
              onChange={setText}
              placeholder={t("placeholder")}
              isOtherText={isTime}
              keepsFocusOnSelect
              supportsMathModifiers
              supportsStreamModifiers
            />
          </div>
          <IconButton
            size="small"
            title={t("previous")}
            aria-label={t("previous")}
            disabled={text === "" || isTime}
            onClick={() => {
              go("backward");
            }}
          >
            <ChevronLeftIcon fontSize="small" />
          </IconButton>
          <IconButton
            size="small"
            title={nextTitle}
            aria-label={nextTitle}
            disabled={text === ""}
            onClick={() => {
              go("forward");
            }}
          >
            <ChevronRightIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" title={t("close")} aria-label={t("close")} onClick={hide}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </div>
        <div className={classes.status}>
          <Typography
            variant="caption"
            noWrap
            role="status"
            className={cx(isProblem && classes.error)}
          >
            <StatusText status={status} formatTime={formatTime} />
          </Typography>
          {/* Outside the status, which a screen reader reads at every change */}
          {status.type === "searching" && status.percent != undefined && (
            <Typography variant="caption">{status.percent}%</Typography>
          )}
          {status.type === "searching" && (
            <Button size="small" onClick={stop}>
              {t("stop")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function StatusText({
  status,
  formatTime,
}: {
  status: GoToStatus;
  formatTime: ReturnType<typeof useAppTimeFormat>["formatTime"];
}): string {
  const { t } = useTranslation("goTo");
  switch (status.type) {
    case "idle":
      return t("hint");
    case "searching":
      return t("searching");
    case "found":
      return t("foundAt", { time: formatTime(status.time) });
    case "went":
      return t("wentTo", { time: formatTime(status.time) });
    case "none":
      return t(
        status.staysTrue ? "staysTrue" : status.direction === "forward" ? "noNext" : "noPrevious",
      );
    case "problem":
      return t(status.problem, { topic: status.topic });
    case "error":
      return status.message;
  }
}
