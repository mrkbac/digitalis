// SPDX-License-Identifier: MPL-2.0

import {
  acceptCompletion,
  clearSnippet,
  closeBrackets,
  closeCompletion,
  completionKeymap,
  deleteBracketPair,
  nextSnippetField,
  prevSnippetField,
} from "@codemirror/autocomplete";
import { history, indentLess, indentMore } from "@codemirror/commands";
import { typescriptLanguage } from "@codemirror/lang-javascript";
import {
  bracketMatching,
  codeFolding,
  foldGutter,
  indentOnInput,
  indentUnit,
} from "@codemirror/language";
import { closeSearchPanel, highlightSelectionMatches } from "@codemirror/search";
import {
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type StateCommand,
} from "@codemirror/state";
import {
  type Command,
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  type KeyBinding,
  keymap,
  lineNumbers,
  rectangularSelection,
  tooltips,
} from "@codemirror/view";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { vscodeKeymap } from "@replit/codemirror-vscode-keymap";

import { colorizeCode } from "./colorizeCode";
import { commandKeys, currentSystem, EDITOR_COMMANDS } from "./commands";
import { scriptCompletion } from "./completion";
import { scriptDiagnostics } from "./diagnostics";
import { overviewRuler } from "./overviewRuler";
import { searchPanel } from "./searchPanel";
import { stickyScroll } from "./stickyScroll";
import { expandedSelections } from "./textCommands";
import { closeHover, closeSignature, nextSignature, previousSignature, typeInfo } from "./typeInfo";

const TAB_SIZE = 2;

/** Several cursors become one, and a selection becomes a cursor. */
const simplify: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  if (ranges.length === 1 && main.empty) {
    return false;
  }
  dispatch(
    state.update({
      selection:
        ranges.length > 1 ? EditorSelection.single(main.anchor, main.head) : { anchor: main.head },
    }),
  );
  return true;
};

/** Selected lines are indented, a cursor gets spaces up to the next tab stop. */
const indentWithTab: Command = (view) => {
  const { state } = view;
  if (state.readOnly) {
    return false;
  }
  if (state.selection.ranges.some(({ empty }) => !empty)) {
    return indentMore(view);
  }
  view.dispatch(
    state.changeByRange(({ head }) => {
      const column = head - state.doc.lineAt(head).from;
      const insert = " ".repeat(TAB_SIZE - (column % TAB_SIZE));
      return {
        changes: { from: head, insert },
        range: EditorSelection.cursor(head + insert.length),
      };
    }),
    { scrollIntoView: true, userEvent: "input" },
  );
  return true;
};

const SEARCH_COMMANDS = new Set(
  EDITOR_COMMANDS.filter(({ id }) =>
    ["save", "find", "replace", "findNext", "findPrevious", "goToLine"].includes(id),
  ).map(({ run }) => run),
);

/**
 * Keys that mean something else while a list or hint is open come first, then our commands, and
 * last the moving and deleting keys of VS Code.
 */
export const scriptEditorKeys: readonly KeyBinding[] = [
  ...completionKeymap.filter(({ key }) => key !== "Ctrl-Space"),
  { key: "Tab", run: acceptCompletion },
  { key: "Tab", run: nextSnippetField, shift: prevSnippetField },
  { key: "ArrowDown", run: nextSignature },
  { key: "ArrowUp", run: previousSignature },
  // One step for each press
  { key: "Escape", run: closeCompletion },
  { key: "Escape", run: closeSignature },
  { key: "Escape", run: closeHover },
  { key: "Escape", run: clearSnippet },
  { key: "Escape", run: closeSearchPanel, scope: "editor search-panel" },
  { key: "Escape", run: simplify },
  { key: "Tab", run: indentWithTab, shift: indentLess },
  { key: "Backspace", run: deleteBracketPair },
  ...commandKeys.map((binding) =>
    binding.run && SEARCH_COMMANDS.has(binding.run)
      ? { ...binding, scope: "editor search-panel" }
      : binding,
  ),
  ...vscodeKeymap,
];

/**
 * Shift with a letter and Ctrl, Alt or Cmd, read from the key that is pressed: Option on a Mac turns
 * the letter into another character, and CodeMirror then finds no key for it.
 */
const shiftedKeys = Prec.highest(
  EditorView.domEventHandlers({
    keydown: (event, view) => {
      // oxlint-disable-next-line typescript/no-deprecated -- `code` ignores the keyboard layout
      const { keyCode } = event;
      if (!event.shiftKey || keyCode < 65 || keyCode > 90) {
        return false;
      }
      const system = currentSystem();
      const letter = String.fromCharCode(keyCode).toLowerCase();
      const pressed = [
        event.altKey && "Alt",
        event.ctrlKey && (system === "mac" ? "Ctrl" : "Mod"),
        event.metaKey && "Mod",
        "Shift",
        letter,
      ].filter((part) => part !== false);
      const command = commandKeys.find((binding) => {
        const spec = binding[system] ?? binding.key;
        const parts = spec
          ?.split("-")
          .map((part) => (part === "Cmd" || (part === "Ctrl" && system !== "mac") ? "Mod" : part));
        return parts?.length === pressed.length && pressed.every((part) => parts.includes(part));
      });
      return command?.run?.(view) ?? false;
    },
  }),
);

/** Popups stay in the part of the window that an on-screen keyboard leaves visible. */
function visibleArea(view: EditorView) {
  const { innerWidth, innerHeight, visualViewport } = view.dom.ownerDocument.defaultView ?? window;
  const top = visualViewport?.offsetTop ?? 0;
  const left = visualViewport?.offsetLeft ?? 0;
  const bottom = top + (visualViewport?.height ?? innerHeight);
  // Below the code are the keys that a phone's keyboard lacks
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  return {
    top,
    left,
    right: left + (visualViewport?.width ?? innerWidth),
    bottom: isTouch ? Math.min(bottom, view.scrollDOM.getBoundingClientRect().bottom) : bottom,
  };
}

/** Everything about the editor that doesn't depend on the script or the theme. */
export function scriptEditorSetup(): Extension {
  return [
    lineNumbers(),
    foldGutter({
      markerDOM: (isOpen) => {
        const mark = document.createElement("span");
        mark.className = `cm-foldMark cm-foldMark-${isOpen ? "open" : "closed"}`;
        mark.textContent = isOpen ? "⌄" : "›";
        return mark;
      },
    }),
    codeFolding(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(TAB_SIZE),
    indentUnit.of(" ".repeat(TAB_SIZE)),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    // The mouse gestures of VS Code: Alt-click adds a cursor, Shift-Alt-drag selects a column
    EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
    rectangularSelection({
      eventFilter: (event) =>
        event.button === 1 || (event.button === 0 && event.altKey && event.shiftKey),
    }),
    crosshairCursor({ key: "Alt" }),
    highlightSelectionMatches({ highlightWordAroundCursor: false }),
    typescriptLanguage,
    indentationMarkers({
      highlightActiveBlock: true,
      thickness: 1,
      colors: {
        light: "var(--divider)",
        dark: "var(--divider)",
        activeLight: "var(--text-disabled)",
        activeDark: "var(--text-disabled)",
      },
    }),
    colorizeCode,
    tooltips({ position: "fixed", tooltipSpace: visibleArea }),
    scriptCompletion,
    scriptDiagnostics,
    typeInfo,
    searchPanel,
    stickyScroll,
    overviewRuler,
    expandedSelections,
    shiftedKeys,
    // Before the keys that the extensions above bring along
    Prec.high(keymap.of(scriptEditorKeys)),
  ];
}
