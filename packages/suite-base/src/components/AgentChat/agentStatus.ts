// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";
import { create } from "zustand";

import { showToast } from "@digitalis/suite-base/ui/toast";

export type ToolProgress = {
  tool: string;
  /** 0 to 1 */
  fraction: number;
  /** What it is at, e.g. "fast.mcap · 3 of 12 files" */
  text: string;
};

/**
 * Whether a change of data source starts a new chat. A chat is about one source, but one that
 * found a recording goes on with it: one opened while nothing was open (from the start page), or
 * one the agent opened itself.
 */
export function shouldResetChat({
  previous,
  next,
  opening,
}: {
  previous: string;
  next: string;
  opening: boolean;
}): boolean {
  return previous !== next && previous !== "" && !opening;
}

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
  /** The agent is opening a data source: the chat goes on with it instead of starting over. */
  opening?: boolean;
  /** How far the running tool is, for tools that read for long (searching many recordings). */
  toolProgress?: ToolProgress;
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
  if (notify && document.hidden) {
    showNotification(title, body, "agent-answer");
  }
}

/** A browser notification, if the user allowed them; clicking it brings the app back. */
function showNotification(title: string, body: string, tag: string): void {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }
  // A short preview: the system's notification center shows and keeps it.
  const preview = body.length > 80 ? `${body.slice(0, 79)}…` : body;
  const notification = new Notification(title, { body: preview, tag });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

/**
 * The agent asks for attention (a watch fired, say): mark the Agent tab unread unless the user is
 * looking at it; a toast while the app shows another tab, and with `notify` (the "notify me"
 * setting) a browser notification while the app itself is hidden.
 */
export function alertUser({
  title,
  body,
  notify,
}: {
  title: string;
  body: string;
  notify: boolean;
}): void {
  const looking = useAgentStatus.getState().tabShown && !document.hidden;
  if (looking) {
    return;
  }
  useAgentStatus.setState({ unread: true });
  if (!document.hidden) {
    showToast(`${title}: ${body}`, { variant: "info" });
  } else if (notify) {
    showNotification(title, body, "agent-alert");
  }
}
