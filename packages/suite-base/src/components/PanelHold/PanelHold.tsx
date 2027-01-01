// SPDX-License-Identifier: MPL-2.0

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StoreApi } from "zustand";

import { Immutable, Time } from "@digitalis/suite";
import {
  ContextInternal,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import type { MessagePipelineInternalState } from "@digitalis/suite-base/components/MessagePipeline/store";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { usePanelTopicsStore } from "@digitalis/suite-base/components/panelTopics";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { ButtonBase } from "@digitalis/suite-base/ui";
import { PauseIcon } from "@digitalis/theme/src/icons";

import { HoldableStore } from "./HoldableStore";
import classes from "./PanelHold.module.css";

/** A panel that stands still at `time` while the others go on */
export type PanelHold = {
  time: Immutable<Time>;
  /** It is about to go on, once its messages are loaded */
  isResuming: boolean;
};

export type PanelHoldControl = {
  hold: PanelHold | undefined;
  toggleHold: () => void;
  /** To be called when the panel follows again */
  endHold: () => void;
};

/**
 * Whether a panel is held. Kept with the mounted panel and never in the layout: after a reload, or
 * with another recording, every panel follows.
 */
export function usePanelHoldControl(): PanelHoldControl {
  const getMessagePipeline = useMessagePipelineGetter();
  const [hold, setHold] = useState<PanelHold>();
  const toggleHold = useCallback(() => {
    const time = getMessagePipeline().playerState.activeData?.currentTime;
    setHold((current) =>
      current
        ? { ...current, isResuming: !current.isResuming }
        : time && { time, isResuming: false },
    );
  }, [getMessagePipeline]);
  const endHold = useCallback(() => {
    setHold(undefined);
  }, []);
  return { hold, toggleHold, endHold };
}

/** Gives the panel inside a message pipeline that stands still while the panel is held. */
export function PanelHoldScope({
  hold,
  endHold,
  children,
}: {
  hold: PanelHold | undefined;
  endHold: () => void;
  children: React.ReactNode;
}): React.ReactNode {
  const base = useContext(ContextInternal);
  return base ? (
    <HoldableScope base={base} isHeld={hold != undefined && !hold.isResuming} endHold={endHold}>
      {children}
    </HoldableScope>
  ) : (
    children
  );
}

function HoldableScope({
  base,
  isHeld,
  endHold,
  children,
}: {
  base: StoreApi<MessagePipelineInternalState>;
  isHeld: boolean;
  endHold: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const store = useMemo(
    () => new HoldableStore(base, { onResumed: endHold, onNeedsData: endHold }),
    [base, endHold],
  );
  // The moment it stands at is gone with the store, e.g. when it shows another compared recording
  useEffect(
    () => () => {
      store.dispose();
      endHold();
    },
    [endHold, store],
  );
  useLayoutEffect(() => {
    if (isHeld) {
      store.hold();
    } else {
      store.resume();
    }
  }, [isHeld, store]);
  return <ContextInternal.Provider value={store}>{children}</ContextInternal.Provider>;
}

/** Holds the panel or lets it go on; undefined for a panel that reads no topic. */
export function usePanelHoldToggle():
  | { isHeld: boolean; title: string; toggle: () => void }
  | undefined {
  const { t } = useTranslation("panelToolbar");
  const { id, hold, toggleHold } = useContext(PanelContext) ?? {};
  const readsTopics = usePanelTopicsStore(
    useCallback(({ readers }) => [...readers.values()].some(({ panelId }) => panelId === id), [id]),
  );
  if (!toggleHold || (!readsTopics && !hold)) {
    return undefined;
  }
  const isHeld = hold != undefined && !hold.isResuming;
  return { isHeld, title: t(isHeld ? "resumePanel" : "pausePanel"), toggle: toggleHold };
}

/** Marks a held panel, so that nobody takes its data for the current one. Goes on when clicked. */
export function PanelHoldMark({
  hold,
  onResume,
}: {
  hold: PanelHold;
  onResume: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("panelToolbar");
  const { formatTime } = useAppTimeFormat();
  return (
    <div className={classes.root} data-testid="panel-hold-mark">
      <ButtonBase
        className={classes.chip}
        disabled={hold.isResuming}
        title={t("resumePanel")}
        onClick={(event) => {
          // Not a click on the panel, which would select it
          event.stopPropagation();
          onResume();
        }}
      >
        <PauseIcon fontSize="inherit" />
        <span className={classes.text}>{t("pausedAt", { time: formatTime(hold.time) })}</span>
      </ButtonBase>
    </div>
  );
}
