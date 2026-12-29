// SPDX-License-Identifier: MPL-2.0

import { insertBracket } from "@codemirror/autocomplete";
import { forEachDiagnostic } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import cx from "clsx";

import { ButtonBase } from "@digitalis/suite-base/ui";
import {
  IdeaIcon,
  InfoIcon,
  MoreHorizontalIcon,
  NavigateIcon,
  SaveIcon,
  SearchIcon,
  UndoIcon,
} from "@digitalis/theme/src/icons";

import classes from "./TouchBar.module.css";
import { quickFix } from "./codemirror/actions";
import { type CommandId, commandTitle, findCommand } from "./codemirror/commands";

/** What phone keyboards hide behind a second or third page. */
const SYMBOLS = [
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  "<",
  ">",
  '"',
  "'",
  "`",
  "=",
  ";",
  ":",
  ".",
  ",",
  "/",
  "|",
  "&",
  "!",
  "?",
  "+",
  "-",
  "*",
  "$",
  "_",
];

const LEADING: { id: CommandId; icon: React.ReactNode }[] = [
  { id: "undo", icon: <UndoIcon fontSize="small" /> },
  { id: "redo", icon: <UndoIcon fontSize="small" className={classes.mirrored} /> },
  { id: "outdentLine", icon: "⇤" },
  { id: "indentLine", icon: "⇥" },
  { id: "triggerSuggest", icon: <IdeaIcon fontSize="small" /> },
];
const CODE: typeof LEADING = [
  { id: "showHover", icon: <InfoIcon fontSize="small" /> },
  { id: "goToDefinition", icon: <NavigateIcon fontSize="small" /> },
  { id: "find", icon: <SearchIcon fontSize="small" /> },
];
const TRAILING: typeof LEADING = [
  { id: "commandPalette", icon: <MoreHorizontalIcon fontSize="small" /> },
  { id: "save", icon: <SaveIcon fontSize="small" /> },
];

function typeSymbol(view: EditorView, symbol: string): void {
  view.dispatch(
    // Closes what it opens, as typing it would
    insertBracket(view.state, symbol) ??
      view.state.update(view.state.replaceSelection(symbol), {
        scrollIntoView: true,
        userEvent: "input.type",
      }),
  );
  view.focus();
}

function problemAtCursor(state: EditorState): string | undefined {
  const { head } = state.selection.main;
  let problem: string | undefined;
  forEachDiagnostic(state, ({ severity, message }, from, to) => {
    if (severity !== "hint" && from <= head && head <= to) {
      problem ??= message;
    }
  });
  return problem;
}

/**
 * The keys that an on-screen keyboard lacks and the commands that need a pointer or shortcuts
 * elsewhere, in a row above the keyboard. The problem at the cursor shows here too, as there is no
 * pointer to rest on it.
 */
export function TouchBar({
  view,
  state,
}: {
  view: EditorView;
  state: EditorState;
}): React.JSX.Element {
  const problem = problemAtCursor(state);
  const renderCommand = ({ id, icon }: (typeof LEADING)[number]) => (
    <ButtonBase
      key={id}
      className={classes.key}
      aria-label={commandTitle(id)}
      onClick={() => {
        findCommand(id).run(view);
      }}
    >
      {icon}
    </ButtonBase>
  );
  return (
    <div
      className={classes.root}
      // The keyboard would close if the code lost the focus
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      {problem != undefined && (
        <ButtonBase
          className={classes.problem}
          disabled={state.readOnly}
          onClick={() => {
            quickFix(view);
          }}
        >
          {problem}
        </ButtonBase>
      )}
      <div className={classes.row}>
        <div className={classes.keys}>
          {(state.readOnly ? CODE : [...LEADING, ...CODE]).map(renderCommand)}
          {!state.readOnly &&
            SYMBOLS.map((symbol) => (
              <ButtonBase
                key={symbol}
                className={cx(classes.key, classes.symbol)}
                onClick={() => {
                  typeSymbol(view, symbol);
                }}
              >
                {symbol}
              </ButtonBase>
            ))}
        </div>
        {(state.readOnly ? TRAILING.slice(0, 1) : TRAILING).map(renderCommand)}
      </div>
    </div>
  );
}
