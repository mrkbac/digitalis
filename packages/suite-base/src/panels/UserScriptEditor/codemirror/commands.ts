// SPDX-License-Identifier: MPL-2.0

import { startCompletion } from "@codemirror/autocomplete";
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  cursorMatchingBracket,
  deleteLine,
  deleteLineBoundaryBackward,
  deleteLineBoundaryForward,
  deleteTrailingWhitespace,
  indentLess,
  indentMore,
  indentSelection,
  insertBlankLine,
  lineComment,
  lineUncomment,
  moveLineDown,
  moveLineUp,
  redo,
  redoSelection,
  selectAll,
  selectLine,
  toggleBlockComment,
  toggleComment,
  transposeChars,
  undo,
  undoSelection,
} from "@codemirror/commands";
import { foldAll, foldCode, toggleFold, unfoldAll, unfoldCode } from "@codemirror/language";
import { nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import {
  findNext,
  findPrevious,
  openSearchPanel,
  selectNextOccurrence,
  selectSelectionMatches,
} from "@codemirror/search";
import { EditorSelection } from "@codemirror/state";
import type { Command, KeyBinding } from "@codemirror/view";
import { t } from "i18next";

import type { scriptEditorCommands } from "@digitalis/suite-base/i18n/en/scriptEditorCommands";
import { showToast } from "@digitalis/suite-base/ui/toast";
import {
  formatKeyboardShortcut,
  type ModifierKeys,
} from "@digitalis/suite-base/util/formatKeyboardShortcut";

import {
  formatDocument,
  formatSelection,
  goToDefinition,
  goToLine,
  goToReferences,
  goToSymbol,
  organizeImports,
  quickFix,
  renameSymbol,
  saveScript,
} from "./actions";
import { ask, scriptFile } from "./host";
import { openReplacePanel } from "./searchPanel";
import {
  addCursorsToLineEnds,
  copiedText,
  copyText,
  deleteDuplicateLines,
  expandSelection,
  foldBlockComments,
  foldLevel,
  foldRecursively,
  insertLineAbove,
  joinLines,
  pasteText,
  reverseLines,
  shrinkSelection,
  sortLinesAscending,
  sortLinesDescending,
  toCamelCase,
  toKebabCase,
  toLowerCase,
  toPascalCase,
  toSnakeCase,
  toTitleCase,
  toUpperCase,
  unfoldRecursively,
} from "./textCommands";
import { showHover, showSignature } from "./typeInfo";

export type CommandId = keyof typeof scriptEditorCommands;

type Keys = Pick<KeyBinding, "key" | "mac" | "win" | "linux">;

export type EditorCommand = {
  id: CommandId;
  run: Command;
  /** VS Code's keys, the first one shown. */
  keys?: readonly Keys[];
  /** Left out of the palette and turned off in read-only files. */
  isEdit?: boolean;
};

/** All the uses of a name, or all equal texts, as selections to type over. */
const changeAllOccurrences: Command = (view) => {
  const { state } = view;
  const { head } = state.selection.main;
  void ask(state, async (language, path) => await language.highlights(path, head)).then((found) => {
    if (view.state.doc !== state.doc) {
      return;
    }
    if (found && found.length > 0) {
      const index = found.findIndex(({ from, to }) => from <= head && head <= to);
      view.dispatch({
        selection: EditorSelection.create(
          found.map(({ from, to }) => EditorSelection.range(from, to)),
          Math.max(0, index),
        ),
      });
    } else {
      selectAllOfWord(view);
    }
  });
  return true;
};

/** At a cursor, the word there is what to look for. */
const selectAllOfWord: Command = (view) =>
  selectNextOccurrence(view) && (selectSelectionMatches(view) || true);

function showClipboardError(error: unknown): void {
  console.warn(error);
  showToast(t("scriptEditor:clipboardFailed"), { variant: "error" });
}

const copy: Command = (view) => {
  void copyText(view, copiedText(view.state).text).catch(showClipboardError);
  return true;
};

const cut: Command = (view) => {
  const { doc } = view.state;
  const { text, ranges } = copiedText(view.state);
  void copyText(view, text)
    .then(() => {
      if (view.state.doc === doc) {
        view.dispatch({ changes: ranges, userEvent: "delete.cut" });
      }
    })
    .catch(showClipboardError);
  return true;
};

const paste: Command = (view) => {
  void pasteText(view).catch(showClipboardError);
  return true;
};

const commandPalette: Command = (view) => {
  const { readOnly } = view.state;
  view.state.facet(scriptFile)?.host.pick(view, {
    placeholder: t("scriptEditor:commandsPlaceholder"),
    emptyText: t("scriptEditor:noResults"),
    items: EDITOR_COMMANDS.filter(
      ({ id, isEdit }) => id !== "commandPalette" && !(readOnly && isEdit === true),
    ).map((command) => ({
      id: command.id,
      title: commandTitle(command.id),
      shortcut: keysLabel(command),
      run: () => {
        view.focus();
        command.run(view);
      },
    })),
  });
  return true;
};

/**
 * Everything the editor can do besides typing and moving the cursor. The key map, the palette, the
 * menu and the touch bar all read this list. The keys are those of VS Code on each system.
 */
export const EDITOR_COMMANDS: readonly EditorCommand[] = [
  { id: "commandPalette", run: commandPalette, keys: [{ key: "F1" }, { key: "Mod-Shift-p" }] },
  { id: "save", run: saveScript, keys: [{ key: "Mod-s" }], isEdit: true },

  // Language
  { id: "goToDefinition", run: goToDefinition, keys: [{ key: "F12" }, { key: "Mod-F12" }] },
  { id: "goToReferences", run: goToReferences, keys: [{ key: "Shift-F12" }] },
  { id: "goToSymbol", run: goToSymbol, keys: [{ key: "Mod-Shift-o" }] },
  { id: "goToLine", run: goToLine, keys: [{ key: "Ctrl-g" }] },
  { id: "goToBracket", run: cursorMatchingBracket, keys: [{ key: "Mod-Shift-\\" }] },
  { id: "nextProblem", run: nextDiagnostic, keys: [{ key: "F8" }, { key: "Alt-F8" }] },
  {
    id: "previousProblem",
    run: previousDiagnostic,
    keys: [{ key: "Shift-F8" }, { key: "Shift-Alt-F8" }],
  },
  {
    id: "triggerSuggest",
    run: startCompletion,
    keys: [{ key: "Ctrl-Space" }, { mac: "Cmd-i" }, { mac: "Alt-Escape" }],
    isEdit: true,
  },
  { id: "triggerParameterHints", run: showSignature, keys: [{ key: "Mod-Shift-Space" }] },
  { id: "showHover", run: showHover, keys: [{ key: "Mod-k Mod-i" }] },
  { id: "quickFix", run: quickFix, keys: [{ key: "Mod-." }], isEdit: true },
  { id: "rename", run: renameSymbol, keys: [{ key: "F2" }], isEdit: true },
  {
    id: "changeAllOccurrences",
    run: changeAllOccurrences,
    keys: [{ key: "Mod-F2" }],
    isEdit: true,
  },
  {
    id: "formatDocument",
    run: formatDocument,
    keys: [{ key: "Shift-Alt-f", linux: "Ctrl-Shift-i" }],
    isEdit: true,
  },
  { id: "formatSelection", run: formatSelection, keys: [{ key: "Mod-k Mod-f" }], isEdit: true },
  { id: "organizeImports", run: organizeImports, keys: [{ key: "Shift-Alt-o" }], isEdit: true },

  // Search
  { id: "find", run: openSearchPanel, keys: [{ key: "Mod-f" }] },
  {
    id: "replace",
    run: openReplacePanel,
    keys: [{ key: "Ctrl-h", mac: "Cmd-Alt-f" }],
    isEdit: true,
  },
  { id: "findNext", run: findNext, keys: [{ key: "F3", mac: "Cmd-g" }, { mac: "F3" }] },
  {
    id: "findPrevious",
    run: findPrevious,
    keys: [{ key: "Shift-F3", mac: "Cmd-Shift-g" }, { mac: "Shift-F3" }],
  },

  // Selections
  { id: "selectAll", run: selectAll, keys: [{ key: "Mod-a" }] },
  { id: "selectLine", run: selectLine, keys: [{ key: "Mod-l" }] },
  {
    id: "expandSelection",
    run: expandSelection,
    keys: [{ key: "Shift-Alt-ArrowRight", mac: "Ctrl-Shift-Cmd-ArrowRight" }],
  },
  {
    id: "shrinkSelection",
    run: shrinkSelection,
    keys: [{ key: "Shift-Alt-ArrowLeft", mac: "Ctrl-Shift-Cmd-ArrowLeft" }],
  },
  { id: "addNextMatch", run: selectNextOccurrence, keys: [{ key: "Mod-d" }] },
  {
    id: "addCursorAbove",
    run: addCursorAbove,
    keys: [{ key: "Ctrl-Alt-ArrowUp", mac: "Cmd-Alt-ArrowUp" }, { linux: "Shift-Alt-ArrowUp" }],
  },
  {
    id: "addCursorBelow",
    run: addCursorBelow,
    keys: [
      { key: "Ctrl-Alt-ArrowDown", mac: "Cmd-Alt-ArrowDown" },
      { linux: "Shift-Alt-ArrowDown" },
    ],
  },
  {
    id: "selectAllMatches",
    run: (view) => selectSelectionMatches(view) || selectAllOfWord(view),
    keys: [{ key: "Mod-Shift-l" }],
  },
  { id: "addCursorsToLineEnds", run: addCursorsToLineEnds, keys: [{ key: "Shift-Alt-i" }] },
  { id: "cursorUndo", run: undoSelection, keys: [{ key: "Mod-u" }] },
  { id: "cursorRedo", run: redoSelection },

  // Lines
  {
    id: "undo",
    run: undo,
    keys: [{ key: "Mod-z" }],
    isEdit: true,
  },
  {
    id: "redo",
    run: redo,
    keys: [{ key: "Mod-Shift-z", win: "Ctrl-y" }, { key: "Mod-y" }, { key: "Mod-Shift-z" }],
    isEdit: true,
  },
  { id: "moveLineUp", run: moveLineUp, keys: [{ key: "Alt-ArrowUp" }], isEdit: true },
  { id: "moveLineDown", run: moveLineDown, keys: [{ key: "Alt-ArrowDown" }], isEdit: true },
  {
    id: "copyLineUp",
    run: copyLineUp,
    keys: [{ key: "Shift-Alt-ArrowUp", linux: "Ctrl-Shift-Alt-ArrowUp" }],
    isEdit: true,
  },
  {
    id: "copyLineDown",
    run: copyLineDown,
    keys: [{ key: "Shift-Alt-ArrowDown", linux: "Ctrl-Shift-Alt-ArrowDown" }],
    isEdit: true,
  },
  { id: "deleteLine", run: deleteLine, keys: [{ key: "Mod-Shift-k" }], isEdit: true },
  { id: "insertLineBelow", run: insertBlankLine, keys: [{ key: "Mod-Enter" }], isEdit: true },
  {
    id: "insertLineAbove",
    run: insertLineAbove,
    keys: [{ key: "Mod-Shift-Enter" }],
    isEdit: true,
  },
  { id: "indentLine", run: indentMore, keys: [{ key: "Mod-]" }], isEdit: true },
  { id: "outdentLine", run: indentLess, keys: [{ key: "Mod-[" }], isEdit: true },
  { id: "reindentLines", run: indentSelection, isEdit: true },
  { id: "toggleLineComment", run: toggleComment, keys: [{ key: "Mod-/" }], isEdit: true },
  {
    id: "toggleBlockComment",
    run: toggleBlockComment,
    keys: [{ key: "Shift-Alt-a", linux: "Ctrl-Shift-a" }],
    isEdit: true,
  },
  { id: "addLineComment", run: lineComment, keys: [{ key: "Mod-k Mod-c" }], isEdit: true },
  { id: "removeLineComment", run: lineUncomment, keys: [{ key: "Mod-k Mod-u" }], isEdit: true },
  { id: "joinLines", run: joinLines, keys: [{ mac: "Ctrl-j" }], isEdit: true },
  { id: "sortLinesAscending", run: sortLinesAscending, isEdit: true },
  { id: "sortLinesDescending", run: sortLinesDescending, isEdit: true },
  { id: "reverseLines", run: reverseLines, isEdit: true },
  { id: "deleteDuplicateLines", run: deleteDuplicateLines, isEdit: true },
  { id: "deleteLineLeft", run: deleteLineBoundaryBackward, isEdit: true },
  { id: "deleteLineRight", run: deleteLineBoundaryForward, isEdit: true },
  {
    id: "trimTrailingWhitespace",
    run: deleteTrailingWhitespace,
    keys: [{ key: "Mod-k Mod-x" }],
    isEdit: true,
  },
  { id: "transposeLetters", run: transposeChars, keys: [{ mac: "Ctrl-t" }], isEdit: true },
  { id: "toUpperCase", run: toUpperCase, isEdit: true },
  { id: "toLowerCase", run: toLowerCase, isEdit: true },
  { id: "toTitleCase", run: toTitleCase, isEdit: true },
  { id: "toCamelCase", run: toCamelCase, isEdit: true },
  { id: "toPascalCase", run: toPascalCase, isEdit: true },
  { id: "toSnakeCase", run: toSnakeCase, isEdit: true },
  { id: "toKebabCase", run: toKebabCase, isEdit: true },

  // Folding
  { id: "fold", run: foldCode, keys: [{ key: "Ctrl-Shift-[", mac: "Cmd-Alt-[" }] },
  { id: "unfold", run: unfoldCode, keys: [{ key: "Ctrl-Shift-]", mac: "Cmd-Alt-]" }] },
  { id: "toggleFold", run: toggleFold, keys: [{ key: "Mod-k Mod-l" }] },
  { id: "foldRecursively", run: foldRecursively, keys: [{ key: "Mod-k Mod-[" }] },
  { id: "unfoldRecursively", run: unfoldRecursively, keys: [{ key: "Mod-k Mod-]" }] },
  { id: "foldAll", run: foldAll, keys: [{ key: "Mod-k Mod-0" }] },
  { id: "unfoldAll", run: unfoldAll, keys: [{ key: "Mod-k Mod-j" }] },
  { id: "foldBlockComments", run: foldBlockComments, keys: [{ key: "Mod-k Mod-/" }] },
  { id: "foldLevel1", run: foldLevel(1), keys: [{ key: "Mod-k Mod-1" }] },
  { id: "foldLevel2", run: foldLevel(2), keys: [{ key: "Mod-k Mod-2" }] },
  { id: "foldLevel3", run: foldLevel(3), keys: [{ key: "Mod-k Mod-3" }] },
  { id: "foldLevel4", run: foldLevel(4), keys: [{ key: "Mod-k Mod-4" }] },
];

/** The browser has keys of its own for these, so only the menu lists them. */
export const CLIPBOARD_COMMANDS: readonly EditorCommand[] = [
  { id: "cut", run: cut, keys: [{ key: "Mod-x" }], isEdit: true },
  { id: "copy", run: copy, keys: [{ key: "Mod-c" }] },
  { id: "paste", run: paste, keys: [{ key: "Mod-v" }], isEdit: true },
];

export function findCommand(id: CommandId): EditorCommand {
  return [...EDITOR_COMMANDS, ...CLIPBOARD_COMMANDS].find((command) => command.id === id)!;
}

export function commandTitle(id: CommandId): string {
  return t(`scriptEditorCommands:${id}`);
}

export const commandKeys: KeyBinding[] = EDITOR_COMMANDS.flatMap(({ keys = [], run }) =>
  // Also with nothing to do, such as undo in a new script, the key must not reach the browser
  keys.map((key) => ({ ...key, run, preventDefault: true })),
);

type System = "mac" | "win" | "linux";

export function currentSystem(): System {
  const { userAgent } = navigator;
  return /Mac|iPhone|iPad/.test(userAgent) ? "mac" : userAgent.includes("Win") ? "win" : "linux";
}

const KEY_NAMES: Partial<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};
const MODIFIERS: Partial<Record<string, ModifierKeys>> = {
  Mod: "Meta",
  Cmd: "Meta",
  Ctrl: "Control",
  Alt: "Alt",
  Shift: "Shift",
};

/** The keys of a command as the app shows them, e.g. "⌘K ⌘F". */
export function keysLabel(
  { keys = [] }: Pick<EditorCommand, "keys">,
  system: System = currentSystem(),
): string | undefined {
  const spec = keys.map((key) => key[system] ?? key.key).find((key) => key != undefined);
  return spec
    ?.split(" ")
    .map((stroke) => {
      const parts = stroke.split("-");
      const key = parts.at(-1)!;
      return formatKeyboardShortcut(
        KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key),
        parts.slice(0, -1).flatMap((part) => MODIFIERS[part] ?? []),
      );
    })
    .join(" ");
}
