// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

export enum AppSetting {
  // General
  COLOR_SCHEME = "colorScheme",
  TIMEZONE = "timezone",
  TIME_FORMAT = "time.format",
  MESSAGE_RATE = "messageRate",
  DEFAULT_STEP_SIZE = "stepSize",
  PLAYBACK_PREVIEW_TOPIC = "playback.previewTopic",
  COMPACT_PANELS = "ui.compactPanels",

  // Advanced
  /** Off unless the user turns it on, on each device (see util/crashReporter) */
  CRASH_REPORTS = "crashReports",
  EXTENSION_SANDBOX = "extensions.sandbox",
  SHOW_DEBUG_PANELS = "showDebugPanels",
  ENABLE_MEMORY_USE_INDICATOR = "dev.memory-use-indicator",
}
