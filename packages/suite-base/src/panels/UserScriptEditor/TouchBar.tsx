// SPDX-License-Identifier: MPL-2.0

import { insertBracket } from "@codemirror/autocomplete";
import { forEachDiagnostic } from "@codemirror/lint";
import { closeSearchPanel, searchPanelOpen } from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import cx from "clsx";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";

import { ButtonBase, Tooltip } from "@digitalis/suite-base/ui";
import {
  CloseIcon,
  InfoIcon,
  ListIcon,
  MoreHorizontalIcon,
  NavigateIcon,
  SaveIcon,
  SearchIcon,
  UndoIcon,
} from "@digitalis/theme/src/icons";

import classes from "./TouchBar.module.css";
import { quickFix } from "./codemirror/actions";
import { type CommandId, commandTitle, findCommand } from "./codemirror/commands";
import { closePopups, hasPopup } from "./codemirror/typeInfo";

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

type Tool = { id: CommandId; icon: ReactNode };

const EDIT_TOOLS: Tool[] = [
  { id: "undo", icon: <UndoIcon fontSize="small" /> },
  { id: "redo", icon: <UndoIcon fontSize="small" className={classes.mirrored} /> },
  { id: "outdentLine", icon: "⇤" },
  { id: "indentLine", icon: "⇥" },
  { id: "triggerSuggest", icon: <ListIcon fontSize="small" /> },
];
const READ_TOOLS: Tool[] = [
  { id: "find", icon: <SearchIcon fontSize="small" /> },
  { id: "showHover", icon: <InfoIcon fontSize="small" /> },
  { id: "goToDefinition", icon: <NavigateIcon fontSize="small" /> },
];

function typeSymbol(view: EditorView, symbol: string): void {
  const { ownerDocument } = view.dom;
  if (ownerDocument.activeElement?.tagName === "INPUT") {
    // The search field or that of a list. Nothing else types into a field as a key would.
    // oxlint-disable-next-line typescript/no-deprecated -- it has no successor
    ownerDocument.execCommand("insertText", false, symbol);
    return;
  }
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

/** A button that says what it does when a finger rests on it. */
function ToolKey({
  title,
  isDisabled = false,
  onClick,
  children,
}: {
  title: string;
  isDisabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}): React.JSX.Element {
  // Some browsers send a click after a long press too
  const isNameShown = useRef(false);
  return (
    <Tooltip
      title={title}
      placement="top"
      enterTouchDelay={400}
      onOpen={() => {
        isNameShown.current = true;
      }}
    >
      <ButtonBase
        className={classes.key}
        // Not `disabled`: its name can be asked for all the same
        aria-disabled={isDisabled}
        onTouchStart={() => {
          isNameShown.current = false;
        }}
        onClick={() => {
          if (!isDisabled && !isNameShown.current) {
            onClick();
          }
        }}
      >
        {children}
      </ButtonBase>
    </Tooltip>
  );
}

/**
 * What an on-screen keyboard lacks, in rows above it: the commands that need a pointer or shortcuts
 * elsewhere, and the characters of code. The problem at the cursor shows here too, as there is no
 * pointer to rest on it.
 */
export function TouchBar({
  view,
  state,
  isPicking,
  onClosePick,
}: {
  view: EditorView;
  state: EditorState;
  /** Whether a list such as the palette is open. */
  isPicking: boolean;
  onClosePick: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("scriptEditor");
  const problem = problemAtCursor(state);
  const renderTool = ({ id, icon }: Tool) => (
    <ToolKey
      key={id}
      title={commandTitle(id)}
      onClick={() => {
        findCommand(id).run(view);
      }}
    >
      {icon}
    </ToolKey>
  );
  const close = () => {
    if (isPicking) {
      onClosePick();
    } else if (!closePopups(view)) {
      closeSearchPanel(view);
    }
    view.focus();
  };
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
      <div className={classes.rows}>
        <div className={classes.tools}>
          {!state.readOnly && EDIT_TOOLS.map(renderTool)}
          {READ_TOOLS.map(renderTool)}
        </div>
        <div className={classes.fixed}>
          <ToolKey
            title={t("closePopups")}
            isDisabled={!isPicking && !hasPopup(state) && !searchPanelOpen(state)}
            onClick={close}
          >
            <CloseIcon fontSize="small" />
          </ToolKey>
          {renderTool({ id: "commandPalette", icon: <MoreHorizontalIcon fontSize="small" /> })}
          {!state.readOnly && renderTool({ id: "save", icon: <SaveIcon fontSize="small" /> })}
        </div>
        {!state.readOnly && (
          <div className={classes.symbols}>
            {SYMBOLS.map((symbol) => (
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
        )}
      </div>
    </div>
  );
}
