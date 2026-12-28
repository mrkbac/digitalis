// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { XacroParser } from "xacro-parser";

import { parseUrdf } from "./parser";
import { UrdfRobot } from "./types";

export * from "./types";

export async function parseRobot(
  urdfContents: string,
  getFileContents: (url: string) => Promise<string>,
): Promise<UrdfRobot> {
  // Browsers return what comes before the error, which would be only a part of the robot. Except for
  // an undeclared namespace (like `xacro:`) and text after the robot: then it is complete
  const xml = new DOMParser().parseFromString(urdfContents, "text/xml");
  const error = xml.querySelector("parsererror div") ?? xml.querySelector("parsererror");
  if (error && !/namespace|URI|Extra content/i.test(error.textContent)) {
    throw new Error(`Not valid XML: ${error.textContent}`);
  }

  const xacroParser = new XacroParser();
  xacroParser.rospackCommands = { find: (targetPkg) => `package://${targetPkg}` };
  xacroParser.getFileContents = getFileContents;

  const urdf = await xacroParser.parse(urdfContents);
  return parseUrdf(urdf);
}
