// SPDX-License-Identifier: MPL-2.0

import Panel from "@digitalis/suite-base/components/Panel";

import { TransformTree } from "./TransformTree";
import { TransformTreeConfig } from "./types";

const defaultConfig: TransformTreeConfig = {};

export default Panel(
  Object.assign(TransformTree, {
    panelType: "TransformTree",
    defaultConfig,
  }),
);
