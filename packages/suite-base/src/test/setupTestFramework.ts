// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { initI18n } from "@digitalis/suite-base/i18n";
import {
  setupMockSendNotification,
  mockSendNotification,
  mockSetNotificationHandler,
} from "@digitalis/suite-base/test/MockSendNotification";

// Mock out sendNotification for all tests
vi.mock("@digitalis/suite-base/util/sendNotification", async () => {
  const actual = await vi.importActual("@digitalis/suite-base/util/sendNotification");
  return {
    ...actual,
    __esModule: true,
    default: mockSendNotification,
    setNotificationHandler: mockSetNotificationHandler,
  };
});
beforeEach(() => {
  setupMockSendNotification();
});

beforeAll(async () => {
  await initI18n();
});

// Fail every test that calls console.error or console.warn. A test that expects the call checks
// the mock's calls and then clears it with mockClear().
for (const method of ["error", "warn"] as const) {
  const original = console[method];
  // Assigned rather than spied on, so tests can reach the mock as console.error / console.warn
  const mock = (console[method] = vi.fn<(...data: unknown[]) => void>());

  beforeEach(() => {
    mock.mockClear();
  });

  afterEach(() => {
    const calls = mock.mock.calls.filter(([message, component]) => {
      // Base UI updates these after hover delays and DOM changes, outside of any act() of a test
      const isLateUpdate =
        typeof message === "string" &&
        message.startsWith("An update to %s inside a test was not wrapped in act") &&
        /^(CompositeList|Floating|Tooltip)/.test(String(component));
      return !isLateUpdate;
    });
    if (calls.length > 0) {
      // Show the messages so they can be tracked down
      for (const call of calls) {
        original(...call);
      }
      throw new Error(
        `console.${method} was called in the test.\n\n
If this is expected, check the call values via console.${method}.mock.calls and
clear with console.${method}.mockClear()`,
      );
    }
  });
}

// If sendNotification was called during a test the test must also call expectCalledDuringTest()
// to indicate they expected notifications
afterEach(async () => {
  if (mockSendNotification.mock.calls.length > 0) {
    const calls = mockSendNotification.mock.calls;
    mockSendNotification.mockClear();
    // Reset the error handler to the default (no error handler).
    mockSetNotificationHandler();
    throw new Error(
      `sendNotification has been called during this test (call sendNotification.expectCalledDuringTest(); at the end of your test if you expect this): ${JSON.stringify(
        calls,
      )}`,
    );
  }
});
