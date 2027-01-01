// SPDX-License-Identifier: MPL-2.0

import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  /** For the panel's scopes: one, or one per side while recordings are compared */
  scopes: PanelHoldScopes;
};

type PanelHoldScopes = {
  onHeld: (store: HoldableStore) => void;
  /** It follows again, or is gone */
  onReleased: (store: HoldableStore) => void;
  /** It can't show the held moment (any longer) */
  onNeedsData: () => void;
};

const resuming = (hold: PanelHold | undefined) => hold && { ...hold, isResuming: true };

/**
 * Whether a panel is held. Kept with the mounted panel and never in the layout: after a reload, or
 * with another recording, every panel follows.
 */
export function usePanelHoldControl(): PanelHoldControl {
  const getMessagePipeline = useMessagePipelineGetter();
  const [hold, setHold] = useState<PanelHold>();
  const toggleHold = useCallback(() => {
    const time = getMessagePipeline().playerState.activeData?.currentTime;
    setHold((current) => (current ? resuming(current) : time && { time, isResuming: false }));
  }, [getMessagePipeline]);
  const [scopes] = useState<PanelHoldScopes>(() => {
    const held = new Set<HoldableStore>();
    return {
      onHeld: (store) => {
        held.add(store);
      },
      onReleased: (store) => {
        if (held.delete(store)) {
          // All sides go on together; the mark stays until the last one does
          setHold(held.size > 0 ? resuming : undefined);
        }
      },
      onNeedsData: () => {
        setHold(resuming);
      },
    };
  });
  return { hold, toggleHold, scopes };
}

/** Gives the panel inside a message pipeline that stands still while the panel is held. */
export function PanelHoldScope({
  hold,
  scopes,
  children,
}: {
  hold: PanelHold | undefined;
  scopes: PanelHoldScopes;
  children: React.ReactNode;
}): React.ReactNode {
  const base = useContext(ContextInternal);
  return base ? (
    <HoldableScope base={base} isHeld={hold != undefined && !hold.isResuming} scopes={scopes}>
      {children}
    </HoldableScope>
  ) : (
    children
  );
}

function HoldableScope({
  base,
  isHeld,
  scopes,
  children,
}: {
  base: StoreApi<MessagePipelineInternalState>;
  isHeld: boolean;
  scopes: PanelHoldScopes;
  children: React.ReactNode;
}): React.JSX.Element {
  const store = useMemo(() => {
    const created: HoldableStore = new HoldableStore(base, {
      onResumed: () => {
        scopes.onReleased(created);
      },
      onNeedsData: scopes.onNeedsData,
    });
    return created;
  }, [base, scopes]);
  // The moment it stands at is gone with the store, e.g. when it shows another compared recording
  useEffect(
    () => () => {
      store.dispose();
      scopes.onReleased(store);
    },
    [scopes, store],
  );
  const followed = useRef<HoldableStore>(undefined);
  useLayoutEffect(() => {
    if (!isHeld) {
      followed.current = store;
      store.resume();
    } else if (followed.current === store) {
      scopes.onHeld(store);
      store.hold();
    } else {
      // A side that shows up while the panel is held never was at the held moment
      scopes.onNeedsData();
    }
  }, [isHeld, scopes, store]);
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
  // Going on takes a moment at most
  if (!toggleHold || hold?.isResuming === true || (!readsTopics && !hold)) {
    return undefined;
  }
  const isHeld = hold != undefined;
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
