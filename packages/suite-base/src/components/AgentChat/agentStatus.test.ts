/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import { answerFinished, shouldResetChat, useAgentStatus, useAgentTabShown } from "./agentStatus";

function setPage(state: "hidden" | "visible") {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}

const notifications: { title: string; options?: NotificationOptions }[] = [];
class FakeNotification {
  public static permission: NotificationPermission = "granted";
  public onclick?: () => void;
  public constructor(title: string, options?: NotificationOptions) {
    notifications.push({ title, options });
  }
  public close(): void {}
}

const LONG_AGO = Date.now() - 60_000;
const finish = ({ startedAt = LONG_AGO, notify = true } = {}) => {
  answerFinished({ startedAt, notify, title: "Answered", body: "the question" });
};

beforeEach(() => {
  notifications.length = 0;
  vi.stubGlobal("Notification", FakeNotification);
  setPage("visible");
  useAgentStatus.setState({ status: "idle", unread: false, tabShown: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("answerFinished", () => {
  it("marks a long answer unread while the Agent tab isn't shown, until it is", () => {
    const { rerender } = renderHook(
      ({ shown }) => {
        useAgentTabShown({ shown });
      },
      { initialProps: { shown: false } },
    );
    finish();
    expect(useAgentStatus.getState().unread).toBe(true);
    // The browser tab is visible: the dot is enough
    expect(notifications).toHaveLength(0);
    rerender({ shown: true });
    expect(useAgentStatus.getState().unread).toBe(false);
  });

  it("ignores quick answers and answers the user saw", () => {
    renderHook(() => {
      useAgentTabShown({ shown: false });
    });
    finish({ startedAt: Date.now() });
    expect(useAgentStatus.getState().unread).toBe(false);

    useAgentStatus.setState({ tabShown: true });
    finish();
    expect(useAgentStatus.getState().unread).toBe(false);
  });

  it("notifies while the browser tab is hidden, only when asked to and allowed", () => {
    renderHook(() => {
      useAgentTabShown({ shown: true });
    });
    setPage("hidden");
    finish({ notify: false });
    expect(useAgentStatus.getState().unread).toBe(true);
    expect(notifications).toHaveLength(0);

    FakeNotification.permission = "denied";
    finish();
    expect(notifications).toHaveLength(0);

    FakeNotification.permission = "granted";
    finish();
    expect(notifications).toEqual([
      { title: "Answered", options: { body: "the question", tag: "agent-answer" } },
    ]);

    // A long question shows as a short preview
    answerFinished({ startedAt: LONG_AGO, notify: true, title: "Answered", body: "x".repeat(200) });
    expect(notifications[1]?.options?.body).toBe(`${"x".repeat(79)}…`);

    // Coming back to the tab with the Agent tab open reads it
    setPage("visible");
    expect(useAgentStatus.getState().unread).toBe(false);
  });
});

describe("shouldResetChat", () => {
  it("goes on with a source opened while nothing was open", () => {
    expect(shouldResetChat({ previous: "", next: "b", opening: false })).toBe(false);
  });
  it("starts over once the source closes", () => {
    expect(shouldResetChat({ previous: "a", next: "", opening: false })).toBe(true);
  });
  it("goes on across a source change the agent makes", () => {
    expect(shouldResetChat({ previous: "a", next: "", opening: true })).toBe(false);
    expect(shouldResetChat({ previous: "a", next: "b", opening: true })).toBe(false);
  });
  it("starts over when the user opens another source", () => {
    expect(shouldResetChat({ previous: "a", next: "b", opening: false })).toBe(true);
  });
});
