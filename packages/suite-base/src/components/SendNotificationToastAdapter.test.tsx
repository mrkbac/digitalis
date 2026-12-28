/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";

import { Toasts } from "@digitalis/suite-base/ui";
import sendNotification from "@digitalis/suite-base/util/sendNotification";

import SendNotificationToastAdapter from "./SendNotificationToastAdapter";

// The real one, which the test setup replaces
vi.unmock("@digitalis/suite-base/util/sendNotification");

it("shows the same error once, and another one next to it", () => {
  render(
    <>
      <SendNotificationToastAdapter />
      <Toasts />
    </>,
  );
  act(() => {
    // As when every frame fails
    for (let frame = 0; frame < 3; frame++) {
      sendNotification("Player ", new Error("no frame"), "app", "error");
    }
    sendNotification("Player ", new Error("no memory"), "app", "error");
  });
  expect(screen.getAllByText("(see details)")).toHaveLength(2);
});
