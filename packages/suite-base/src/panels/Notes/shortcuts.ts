// SPDX-License-Identifier: MPL-2.0

import { KeyboardShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

/** The keys are bound by the note editor from this list; the clicks are handled by the editor's task checkboxes and link handler. */
export const NOTES_SHORTCUTS = [
  {
    id: "notes.finish",
    titleKey: "finishNote",
    keys: [{ key: "Escape" }, { key: "Enter", mod: true }],
  },
  { id: "notes.slashMenu", titleKey: "notesSlashMenu", keys: [{ key: "/" }] },
  {
    id: "notes.toggleTask",
    titleKey: "notesToggleTask",
    keys: [],
    mouse: [{ action: "click" }],
  },
  {
    id: "notes.openLink",
    titleKey: "notesOpenLink",
    keys: [],
    mouse: [{ action: "click", mod: true }],
  },
] as const satisfies readonly KeyboardShortcut[];
