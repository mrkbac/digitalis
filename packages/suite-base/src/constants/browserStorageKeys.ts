// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

// Local storage keys
export const LOCAL_STORAGE_PROFILE_DATA = "studio.profile-data";
export const LOCAL_STORAGE_APP_CONFIGURATION = "studio.app-configuration.";
export const LOCAL_STORAGE_PANEL_LOGS_HEIGHT = "studio.panel-logs-height";

/** The synced settings of each account used in this browser, see services/settingsSync */
export const LOCAL_STORAGE_SYNCED_SETTINGS = "studio.synced-settings";

/** Set while the start page shows a folder's recordings, so the next start lays them out at once */
export const LOCAL_STORAGE_START_HAS_FOLDER = "digitalis.start-has-folder";

/** The panel types shown last, so the next start loads their code early (see util/startPanels) */
export const LOCAL_STORAGE_START_PANELS = "digitalis.start-panels";

export const LOCAL_STORAGE_MONITOR_SETUP = "studio.monitor-setup.";

// Session storage keys
export const SESSION_STORAGE_LOGS_SETTINGS = "blick.logs-settings";
export const SESSION_STORAGE_LICHTBLICK_WORKSPACE = "fox.workspace";
/** Per tab, so a reload reopens the file that tab had open (see util/lastFileSource) */
export const SESSION_STORAGE_LAST_FILE_SOURCE = "lichtblick.lastFileSource";
/** Per tab: the sidebar a narrow window shows as a page ("left", "right" or "") */
export const SESSION_STORAGE_NARROW_SIDEBAR = "digitalis.narrowSidebar";
/** Per tab: the layout link installed from the address; a reload keeps its layout and edits. */
export const SESSION_STORAGE_LAYOUT_LINK = "digitalis.layoutLink";
