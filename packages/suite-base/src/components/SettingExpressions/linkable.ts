// SPDX-License-Identifier: MPL-2.0

import { Immutable, SettingsTreeFieldValue } from "@digitalis/suite";
import type { EditorSettingsTreeField } from "@digitalis/suite-base/components/SettingsTreeEditor/types";

/** A field that can take its value from variables. */
export type LinkableField = Extract<
  SettingsTreeFieldValue,
  { input: "number" | "slider" | "rgb" | "rgba" }
>;

export function isLinkable(
  field: Immutable<EditorSettingsTreeField> | undefined,
): field is Immutable<EditorSettingsTreeField & LinkableField> {
  return (
    field?.input === "number" ||
    field?.input === "slider" ||
    field?.input === "rgb" ||
    field?.input === "rgba"
  );
}
