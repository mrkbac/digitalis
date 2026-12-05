// SPDX-License-Identifier: MPL-2.0

import { enqueueSnackbar } from "notistack";
import { useEffect } from "react";
import { create } from "zustand";

/** Answers quicker than this were waited for: no notice needed. */
const NOTICE_AFTER_MS = 10_000;

/**
 * What the agent is doing, for the sidebar tab: it keeps working while another tab shows. `draft`
 * is text another part of the app puts in the chat's input, such as a panel's "Ask the agent".
 * `unread`: a long answer finished while the user couldn't see it.
 * `focusRequest` counts the "focus the question box" shortcut presses: each one focuses it.
 */
export const useAgentStatus = create<{
  status: "idle" | "working" | "waiting";
  draft?: string;
  unread: boolean;
  /** Whether the Agent tab is the open one in the right sidebar */
  tabShown: boolean;
  focusRequest: number;
}>()(() => ({ status: "idle", unread: false, tabShown: false, focusRequest: 0 }));

/** Tell the store whether the Agent tab is open; seeing it, with the browser tab visible, reads it. */
export function useAgentTabShown({ shown }: { shown: boolean }): void {
  useEffect(() => {
    const update = () => {
      useAgentStatus.setState(
        shown && !document.hidden ? { tabShown: shown, unread: false } : { tabShown: shown },
      );
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
    };
  }, [shown]);
}

/**
 * An answer finished: if it took long and the user isn't looking, mark the Agent tab unread, and
 * with `notify` show a browser notification while the browser tab is hidden.
 */
export function answerFinished({
  startedAt,
  notify,
  title,
  body,
}: {
  startedAt: number;
  notify: boolean;
  title: string;
  body: string;
}): void {
  if (Date.now() - startedAt < NOTICE_AFTER_MS) {
    return;
  }
  if (useAgentStatus.getState().tabShown && !document.hidden) {
    return;
  }
  useAgentStatus.setState({ unread: true });
  const allowed = "Notification" in window && Notification.permission === "granted";
  if (notify && document.hidden && allowed) {
    // A short preview: the system's notification center shows and keeps it.
    const preview = body.length > 80 ? `${body.slice(0, 79)}…` : body;
    const notification = new Notification(title, { body: preview, tag: "agent-answer" });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  }
}

/**
 * The agent asks for attention (a watch fired, say): mark the Agent tab unread unless the user is
 * looking at it; a toast while the app shows another tab, a browser notification (if allowed) while
 * the app itself is hidden.
 */
export function alertUser({ title, body }: { title: string; body: string }): void {
  const looking = useAgentStatus.getState().tabShown && !document.hidden;
  if (looking) {
    return;
  }
  useAgentStatus.setState({ unread: true });
  if (!document.hidden) {
    enqueueSnackbar(`${title}: ${body}`, { variant: "info" });
  } else if ("Notification" in window && Notification.permission === "granted") {
    const notification = new Notification(title, { body, tag: "agent-alert" });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  }
}
