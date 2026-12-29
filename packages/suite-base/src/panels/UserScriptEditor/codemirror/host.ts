// SPDX-License-Identifier: MPL-2.0

import { type EditorState, Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import type { Command as PickItem } from "@digitalis/suite-base/components/CommandPalette/commands";

import type { Location, ScriptLanguage, TextRange } from "../scriptLanguage/types";

export type Pick = {
  placeholder: string;
  /** Shown while nothing matches. */
  emptyText: string;
  items: PickItem[];
  /** Makes items of what is typed, listed above the matching ones. */
  itemsOf?: (query: string) => PickItem[];
  /** What the search field holds first, selected. */
  initialQuery?: string;
  /** The item selected first. */
  selectedIndex?: number;
  /** Shows a place in the code while its item is selected. */
  preview?: Map<string, TextRange>;
};

/** What the code area asks of the panel around it. */
export type EditorHost = {
  /** Takes the code to save. Stays with the script that is open now, whichever is opened next. */
  createSave: () => (code: string) => void;
  isFormattedOnSave: () => boolean;
  /** Opens another file, read-only. */
  openFile: (location: Location) => void;
  /** A searchable list over the code. */
  pick: (view: EditorView, pick: Pick) => void;
};

export type ScriptFile = {
  /** The path of the script in the type checker. */
  path: string;
  language: ScriptLanguage;
  host: EditorHost;
};

export const scriptFile = Facet.define<ScriptFile, ScriptFile | undefined>({
  combine: ([file]) => file,
});

/** Asks the type checker about the code as it is in this state. */
export async function ask<T>(
  state: EditorState,
  call: (language: ScriptLanguage, path: string) => Promise<T>,
): Promise<T | undefined> {
  const file = state.facet(scriptFile);
  if (!file) {
    return undefined;
  }
  // The worker takes calls in order, so the next one sees this text
  const [, result] = await Promise.all([
    // Libraries belong to the type checker, which has the current ones
    state.readOnly ? undefined : file.language.setFile(file.path, state.doc.toString()),
    call(file.language, file.path),
  ]);
  return result;
}
