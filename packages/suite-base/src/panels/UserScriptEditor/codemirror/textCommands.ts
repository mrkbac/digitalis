// SPDX-License-Identifier: MPL-2.0

import { selectParentSyntax } from "@codemirror/commands";
import { foldable, foldedRanges, foldEffect, unfoldEffect } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type StateCommand,
  StateField,
} from "@codemirror/state";
import { type Command, type EditorView } from "@codemirror/view";
import * as _ from "lodash-es";

import clipboard from "@digitalis/suite-base/util/clipboard";
import { mightActuallyBePartial } from "@digitalis/suite-base/util/mightActuallyBePartial";

import type { TextRange } from "../scriptLanguage/types";
import { scriptFile } from "./host";

/** Edits the text of each selection, or of the word at a cursor. */
const transformText =
  (transform: (text: string) => string): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) {
      return false;
    }
    const changes = state.selection.ranges.flatMap((range): ChangeSpec[] => {
      const target = range.empty ? state.wordAt(range.head) : range;
      return target
        ? [
            {
              from: target.from,
              to: target.to,
              insert: transform(state.sliceDoc(target.from, target.to)),
            },
          ]
        : [];
    });
    const set = state.changes(changes);
    dispatch(
      state.update({
        changes: set,
        selection: EditorSelection.create(
          state.selection.ranges.map((range) =>
            range.empty
              ? range.map(set)
              : EditorSelection.range(set.mapPos(range.from, -1), set.mapPos(range.to, 1)),
          ),
          state.selection.mainIndex,
        ),
        userEvent: "input",
      }),
    );
    return true;
  };

export const toUpperCase = transformText((text) => text.toUpperCase());
export const toLowerCase = transformText((text) => text.toLowerCase());
export const toTitleCase = transformText((text) =>
  text.toLowerCase().replaceAll(/(?<![\p{L}\d'])\p{L}/gu, (letter) => letter.toUpperCase()),
);
export const toCamelCase = transformText(_.camelCase);
export const toPascalCase = transformText((text) => _.upperFirst(_.camelCase(text)));
export const toSnakeCase = transformText(_.snakeCase);
export const toKebabCase = transformText(_.kebabCase);

/** Edits the selected lines, or all of them when none is selected. */
const transformLines =
  (transform: (lines: string[]) => string[]): StateCommand =>
  ({ state, dispatch }) => {
    if (state.readOnly) {
      return false;
    }
    const { main } = state.selection;
    const from = main.empty ? 0 : state.doc.lineAt(main.from).from;
    const to = main.empty ? state.doc.length : state.doc.lineAt(main.to).to;
    const insert = transform(state.sliceDoc(from, to).split("\n")).join("\n");
    dispatch(
      state.update({
        changes: { from, to, insert },
        selection: main.empty
          ? { anchor: Math.min(main.head, from + insert.length) }
          : { anchor: from, head: from + insert.length },
        userEvent: "input",
      }),
    );
    return true;
  };

export const sortLinesAscending = transformLines((lines) =>
  [...lines].sort((a, b) => a.localeCompare(b)),
);
export const sortLinesDescending = transformLines((lines) =>
  [...lines].sort((a, b) => b.localeCompare(a)),
);
export const reverseLines = transformLines((lines) => [...lines].reverse());
export const deleteDuplicateLines = transformLines((lines) => [...new Set(lines)]);

export const joinLines: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) {
    return false;
  }
  const changes = state.selection.ranges.flatMap((range) => {
    const first = state.doc.lineAt(range.from);
    const last = state.doc.lineAt(range.to);
    const joins: ChangeSpec[] = [];
    // With no lines selected, the next one is joined to this one
    const end = Math.min(Math.max(last.number, first.number + 1), state.doc.lines);
    for (let number = first.number; number < end; number++) {
      const line = state.doc.line(number);
      const next = state.doc.line(number + 1);
      const trimmed = line.text.trimEnd();
      const indent = next.text.length - next.text.trimStart().length;
      joins.push({
        from: line.from + trimmed.length,
        to: next.from + indent,
        insert: trimmed === "" || indent === next.length ? "" : " ",
      });
    }
    return joins;
  });
  dispatch(state.update({ changes, userEvent: "delete.join", scrollIntoView: true }));
  return true;
};

export const insertLineAbove: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) {
    return false;
  }
  dispatch(
    state.update(
      state.changeByRange((range) => {
        const line = state.doc.lineAt(range.head);
        const indent = /^\s*/.exec(line.text)![0];
        return {
          changes: { from: line.from, insert: `${indent}\n` },
          range: EditorSelection.cursor(line.from + indent.length),
        };
      }),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  return true;
};

export const addCursorsToLineEnds: StateCommand = ({ state, dispatch }) => {
  const cursors: SelectionRange[] = [];
  for (const range of state.selection.ranges) {
    for (let position = range.from; position <= range.to;) {
      const line = state.doc.lineAt(position);
      if (line.from < range.to || range.empty) {
        cursors.push(EditorSelection.cursor(Math.min(line.to, range.empty ? line.to : range.to)));
      }
      position = line.to + 1;
    }
  }
  dispatch(state.update({ selection: EditorSelection.create(cursors), userEvent: "select" }));
  return true;
};

/** The selections that "expand" left, for "shrink" to go back to. */
export const expandedSelections = StateField.define<EditorSelection[]>({
  create: () => [],
  update: (value, transaction) => {
    if (transaction.isUserEvent("select.expand")) {
      return [...value, transaction.startState.selection];
    }
    if (transaction.isUserEvent("select.shrink")) {
      return value.slice(0, -1);
    }
    return transaction.docChanged || transaction.selection ? [] : value;
  },
});

export const expandSelection: Command = (view) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  const word = main.empty && ranges.length === 1 ? state.wordAt(main.head) : undefined;
  if (word) {
    view.dispatch({ selection: word, userEvent: "select.expand" });
    return true;
  }
  return selectParentSyntax({
    state,
    dispatch: ({ newSelection }) => {
      view.dispatch({ selection: newSelection, userEvent: "select.expand" });
    },
  });
};

export const shrinkSelection: Command = (view) => {
  const previous = view.state.field(expandedSelections).at(-1);
  if (previous) {
    view.dispatch({ selection: previous, userEvent: "select.shrink" });
  }
  return true;
};

/** The parts that can be folded, with how many others each is in. */
function foldableParts(state: EditorState): (TextRange & { level: number; line: number })[] {
  const parts: (TextRange & { level: number; line: number })[] = [];
  const open: TextRange[] = [];
  for (let number = 1; number <= state.doc.lines; number++) {
    const line = state.doc.line(number);
    const range = foldable(state, line.from, line.to);
    while (open.length > 0 && open.at(-1)!.to <= line.from) {
      open.pop();
    }
    if (range) {
      open.push(range);
      parts.push({ ...range, level: open.length, line: number });
    }
  }
  return parts;
}

export const foldLevel =
  (level: number): Command =>
  (view) => {
    const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number;
    const parts = foldableParts(view.state).filter(
      // As in VS Code, the part with the cursor stays open
      (part) =>
        part.level === level &&
        !(part.line < cursorLine && cursorLine <= view.state.doc.lineAt(part.to).number),
    );
    view.dispatch({ effects: parts.map(({ from, to }) => foldEffect.of({ from, to })) });
    return true;
  };

export const foldBlockComments: Command = (view) => {
  const parts = foldableParts(view.state).filter(({ line }) =>
    /^\s*\/\*/.test(view.state.doc.line(line).text),
  );
  view.dispatch({ effects: parts.map(({ from, to }) => foldEffect.of({ from, to })) });
  return true;
};

/** The innermost part around the cursor and the ones in it. */
function partsAtCursor(state: EditorState): TextRange[] {
  const line = state.doc.lineAt(state.selection.main.head);
  const parts = foldableParts(state);
  const around = parts.filter(
    (part) => part.line <= line.number && line.from <= state.doc.lineAt(part.to).to,
  );
  const outer = around.at(-1);
  return outer ? parts.filter(({ from, to }) => from >= outer.from && to <= outer.to) : [];
}

export const foldRecursively: Command = (view) => {
  const parts = partsAtCursor(view.state);
  view.dispatch({ effects: parts.map(({ from, to }) => foldEffect.of({ from, to })) });
  return true;
};

export const unfoldRecursively: Command = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const effects = partsAtCursor(view.state).map(({ from, to }) => unfoldEffect.of({ from, to }));
  // Its content is hidden, so the part around the cursor can be the folded one
  foldedRanges(view.state).between(line.from, line.to, (from, to) => {
    effects.push(unfoldEffect.of({ from, to }));
  });
  view.dispatch({ effects });
  return true;
};

/** The one of the window the editor is in: browsers refuse that of a window without the focus. */
function clipboardOf(view: EditorView): Clipboard | undefined {
  const { navigator } = view.dom.ownerDocument.defaultView ?? window;
  // Missing on pages without https
  return mightActuallyBePartial(navigator).clipboard;
}

/** Copies from the menu, where the browser sends no copy event. */
export async function copyText(view: EditorView, text: string): Promise<void> {
  const own = clipboardOf(view);
  await (own ? own.writeText(text) : clipboard.copy(text));
  view.focus();
}

/** Pastes from the menu, where the browser sends no paste event. */
export async function pasteText(view: EditorView): Promise<void> {
  const own = clipboardOf(view);
  if (!own) {
    throw new Error("This page has no access to the clipboard");
  }
  const file = view.state.facet(scriptFile);
  const text = await own.readText();
  if (view.state.facet(scriptFile) !== file) {
    return; // Another file was opened while the browser asked for permission
  }
  view.dispatch(view.state.replaceSelection(text), {
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  view.focus();
}

/** The selected text, or whole lines when nothing is selected, as in VS Code. */
export function copiedText(state: EditorState): { text: string; ranges: TextRange[] } {
  const ranges = state.selection.ranges.some(({ empty }) => !empty)
    ? state.selection.ranges.filter(({ empty }) => !empty).map(({ from, to }) => ({ from, to }))
    : state.selection.ranges.map(({ head }) => {
        const line = state.doc.lineAt(head);
        return { from: line.from, to: Math.min(line.to + 1, state.doc.length) };
      });
  return { text: ranges.map(({ from, to }) => state.sliceDoc(from, to)).join("\n"), ranges };
}
