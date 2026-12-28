// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { RegisteredIconNames } from "@digitalis/suite-base/types/Icons";
import { AppsIcon, FileIcon, SchemaIcon } from "@digitalis/theme/src/icons";

const icons: {
  // This makes it a type error to forget to add an icon here once it has been added to RegisteredIconNames.
  [N in RegisteredIconNames]: React.ReactElement;
} = {
  FileASPX: <FileIcon fontSize="small" />,
  Flow: <SchemaIcon fontSize="small" />,
  OpenFile: <FileIcon fontSize="small" />,
  ROS: <AppsIcon fontSize="small" />,
};

export default icons;
