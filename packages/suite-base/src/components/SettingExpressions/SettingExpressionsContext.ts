// SPDX-License-Identifier: MPL-2.0

import { createContext } from "react";

import { VariableValue } from "@digitalis/suite";

import { SettingExpression } from "./config";

export type SettingExpressionsEditor = {
  expressions: readonly SettingExpression[];
  /** Links the setting at `path`, or unlinks it without an `expression`. */
  setExpression: (
    path: readonly string[],
    expression: string | undefined,
    /** Variables to set in the same step */
    variables?: Record<string, VariableValue>,
  ) => void;
};

/** Undefined where settings can't be linked to variables, e.g. in a form for a message. */
export const SettingExpressionsContext = createContext<SettingExpressionsEditor | undefined>(
  undefined,
);
