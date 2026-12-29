/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { type CommandId, EDITOR_COMMANDS, findCommand, keysLabel } from "./commands";
import { scriptEditorSetup } from "./setup";

// jsdom has no layout
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

function createView(marked: string, extensions: Extension = []): EditorView {
  const position = marked.indexOf("¦");
  return new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: marked.replace("¦", ""),
      selection: { anchor: Math.max(0, position) },
      extensions: [scriptEditorSetup(), extensions],
    }),
  });
}

function run(id: CommandId, marked: string): string {
  const view = createView(marked);
  findCommand(id).run(view);
  const text = view.state.doc.toString();
  view.destroy();
  return text;
}

/** Presses a letter's key, which can type another character with Option. */
function press(view: EditorView, letter: string, key: string, init: KeyboardEventInit): void {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      // oxlint-disable-next-line typescript/no-deprecated -- CodeMirror reads it
      keyCode: letter.toUpperCase().charCodeAt(0),
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EDITOR_COMMANDS", () => {
  it.each(["mac", "win", "linux"] as const)("gives each key to one command on %s", (system) => {
    const keys = EDITOR_COMMANDS.flatMap(({ keys: all = [] }) => [
      ...new Set(all.map((key) => key[system] ?? key.key).filter((key) => key != undefined)),
    ]);
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
  });

  it("shows VS Code's keys", () => {
    expect(keysLabel(findCommand("commandPalette"), "linux")).toBe("F1");
    expect(keysLabel(findCommand("formatDocument"), "linux")).toBe("Ctrl+Shift+I");
    expect(keysLabel(findCommand("formatDocument"), "win")).toBe("Shift+Alt+F");
    expect(keysLabel(findCommand("foldAll"), "linux")).toBe("Ctrl+K Ctrl+0");
  });

  it("runs from its key, also for a letter that Option changes on a Mac", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh; Intel Mac OS X");
    const view = createView("const a = ¦1;");
    press(view, "a", "Å", { altKey: true, shiftKey: true });
    expect(view.state.doc.toString()).toBe("const a = /*  */1;");
    view.destroy();
  });

  it("runs a command with two keys", () => {
    const view = createView("const a = ¦1;");
    press(view, "k", "k", { ctrlKey: true });
    press(view, "c", "c", { ctrlKey: true });
    expect(view.state.doc.toString()).toBe("// const a = 1;");
    view.destroy();
  });

  it("changes nothing in a read-only file", () => {
    const text = "function first() {\n  return second;\n}\n\n";
    const view = createView(text, EditorState.readOnly.of(true));
    for (const { isEdit, run: runCommand } of EDITOR_COMMANDS) {
      if (isEdit === true) {
        view.dispatch({ selection: { anchor: 10 } });
        runCommand(view);
      }
    }
    expect(view.state.doc.toString()).toBe(text);
    view.destroy();
  });
});

describe("text commands", () => {
  it.each<[CommandId, string, string]>([
    ["toUpperCase", "one tw¦o", "one TWO"],
    ["toTitleCase", "one TW¦O", "one Two"],
    ["toCamelCase", "let front_left¦", "let frontLeft"],
    ["toPascalCase", "let front_left¦", "let FrontLeft"],
    ["toSnakeCase", "let frontLeft¦", "let front_left"],
    ["toKebabCase", "let frontLeft¦", "let front-left"],
    ["sortLinesAscending", "c\na\nb", "a\nb\nc"],
    ["sortLinesDescending", "c\na\nb", "c\nb\na"],
    ["reverseLines", "c\na\nb", "b\na\nc"],
    ["deleteDuplicateLines", "a\nb\na", "a\nb"],
    ["joinLines", "first(¦\n    second)", "first( second)"],
    ["insertLineAbove", "  a¦", "  \n  a"],
    ["copyLineDown", "a¦\nb", "a\na\nb"],
    ["moveLineDown", "a¦\nb", "b\na"],
    ["deleteLine", "a¦\nb", "b"],
    ["trimTrailingWhitespace", "a  \nb ", "a\nb"],
  ])("%s", (id, before, after) => {
    expect(run(id, before)).toBe(after);
  });

  it("expands the selection step by step and shrinks it again", () => {
    const view = createView("add(first, sec¦ond);");
    const selected = () => {
      const { from, to } = view.state.selection.main;
      return view.state.sliceDoc(from, to);
    };
    const expand = findCommand("expandSelection").run;
    const shrink = findCommand("shrinkSelection").run;
    expand(view);
    expect(selected()).toBe("second");
    expand(view);
    expect(selected()).toBe("(first, second)");
    shrink(view);
    expect(selected()).toBe("second");
    shrink(view);
    expect(selected()).toBe("");
    view.destroy();
  });
});
