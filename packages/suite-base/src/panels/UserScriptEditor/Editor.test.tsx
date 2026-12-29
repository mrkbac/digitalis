/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentProps, useState } from "react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import Editor from "./Editor";
import { GENERATED_TYPES_PATH } from "./generatedTypesPath";
import type { Script } from "./script";
import type { ScriptLanguage } from "./scriptLanguage/types";
import { createTypescriptLanguage } from "./scriptLanguage/typescriptLanguage";

import "@testing-library/jest-dom/vitest";

const mocks = vi.hoisted(() => ({ language: undefined as unknown }));

// The type checker runs in a worker, which jsdom lacks
vi.mock("./scriptLanguage/acquireScriptLanguage", () => ({
  acquireScriptLanguage: () => ({ language: mocks.language, release: () => {} }),
}));

// jsdom has no layout
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const SCRIPT: Script = { filePath: "first", code: "const a = 1;\n", readOnly: false };

beforeEach(() => {
  mocks.language = Object.fromEntries(
    Object.entries(createTypescriptLanguage()).map(([name, call]) => [
      name,
      async (...args: never[]) => (call as (...given: never[]) => unknown)(...args),
    ]),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function renderEditor(props: Partial<ComponentProps<typeof Editor>> = {}) {
  const save = vi.fn();
  const setScriptOverride = vi.fn();
  let setScript!: (script: Script) => void;
  function Panel() {
    const [script, set] = useState(props.script ?? SCRIPT);
    setScript = set;
    return (
      <Editor
        autoFormatOnSave={false}
        rosLib=""
        typesLib=""
        save={save}
        setScriptOverride={setScriptOverride}
        {...props}
        script={script}
        setScriptCode={(code) => {
          set((old) => ({ ...old, code }));
        }}
      />
    );
  }
  const { unmount } = render(
    <ThemeProvider isDark={false}>
      <Panel />
    </ThemeProvider>,
  );
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!;
  return {
    view,
    unmount,
    save,
    setScriptOverride,
    openScript: (script: Script) => {
      act(() => {
        setScript(script);
      });
    },
    code: () => view.state.doc.toString(),
    type: (insert: string) => {
      act(() => {
        view.dispatch({ changes: { from: view.state.doc.length, insert } });
      });
    },
  };
}

const pressSave = (view: EditorView) => {
  fireEvent.keyDown(view.contentDOM, { key: "s", keyCode: 83, ctrlKey: true });
};

describe("Editor", () => {
  it("saves what was typed", async () => {
    const { view, save, type } = renderEditor();
    type("a+1");
    pressSave(view);
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith("const a = 1;\na+1");
    });
  });

  it("formats before saving when that is on", async () => {
    const { view, save, type, code } = renderEditor({ autoFormatOnSave: true });
    type("if(a>1){\n\tlog(a)\n}");
    pressSave(view);
    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(save).toHaveBeenCalledWith("const a = 1;\nif (a > 1) {\n  log(a);\n}");
    expect(code()).toBe("const a = 1;\nif (a > 1) {\n  log(a);\n}");
  });

  it("formats too when it is saved from outside", async () => {
    const saveRef = { current: undefined as (() => void) | undefined };
    const { save, type } = renderEditor({ autoFormatOnSave: true, saveRef });
    type("const   b=2");

    act(() => saveRef.current?.());

    await waitFor(() => {
      expect(save).toHaveBeenCalledExactlyOnceWith("const a = 1;\nconst b = 2;");
    });
  });

  it("saves the script as it is when the formatter never answers", async () => {
    (mocks.language as ScriptLanguage).format = async () => await new Promise(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { view, save } = renderEditor({ autoFormatOnSave: true });
    vi.useFakeTimers();
    pressSave(view);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(save).toHaveBeenCalledWith(SCRIPT.code);
    vi.mocked(console.error).mockRestore();
  });

  it("saves nothing after it was closed, as the panel has saved the newest text", async () => {
    let answer!: (edits: []) => void;
    (mocks.language as ScriptLanguage).format = async () =>
      await new Promise((resolve) => {
        answer = resolve;
      });
    const { view, save, type, openScript, unmount } = renderEditor({ autoFormatOnSave: true });
    openScript({ filePath: "/library.ts", code: "library", readOnly: true });
    openScript(SCRIPT);
    type("newer");
    pressSave(view);
    unmount();
    await act(async () => {
      answer([]);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the history when a script is renamed, not for another one with its name", () => {
    const script = { ...SCRIPT, id: "one" };
    const { view, type, code, openScript } = renderEditor({ script });
    type("typed");
    openScript({ ...script, filePath: "renamed", code: code() });
    act(() => {
      undo(view);
    });
    expect(code()).toBe(SCRIPT.code);

    openScript({ ...SCRIPT, id: "two", filePath: "renamed", code: "new" });
    act(() => {
      undo(view);
    });
    expect(code()).toBe("new");
  });

  it("neither edits nor saves a library", () => {
    const { view, save } = renderEditor({ script: { ...SCRIPT, readOnly: true } });
    fireEvent.keyDown(view.contentDOM, { key: "Enter", keyCode: 13 });
    pressSave(view);
    expect(view.state.doc.toString()).toBe(SCRIPT.code);
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the history of a script while another one is open", () => {
    const { view, openScript, code, type } = renderEditor();
    type("let b;");
    const edited = code();
    openScript({ filePath: "second", code: "let c;", readOnly: false });
    expect(code()).toBe("let c;");
    act(() => {
      undo(view);
    });
    expect(code()).toBe("let c;");

    openScript({ ...SCRIPT, code: edited });
    expect(code()).toBe(edited);
    act(() => {
      undo(view);
    });
    expect(code()).toBe(SCRIPT.code);
  });

  it("takes over code that was changed elsewhere", () => {
    const { openScript, code, type } = renderEditor();
    type("let b;");
    openScript({ ...SCRIPT, code: "let changed;" });
    expect(code()).toBe("let changed;");
  });

  it("opens the library file that holds a definition", async () => {
    const { view, setScriptOverride } = renderEditor({
      script: { ...SCRIPT, code: 'import { convertToRangeView } from "./pointClouds";\n' },
    });
    act(() => {
      view.dispatch({ selection: { anchor: 12 } });
    });
    fireEvent.keyDown(view.contentDOM, { key: "F12", keyCode: 123 });
    await waitFor(() => {
      expect(setScriptOverride).toHaveBeenCalled();
    });
    const [{ filePath, code, readOnly, selection }] = setScriptOverride.mock.calls[0] as [Script];
    expect(filePath).toMatch(/pointClouds\.ts$/);
    expect(readOnly).toBe(true);
    expect(code.slice(selection?.from, selection?.to)).toBe("convertToRangeView");
  });

  it("finds while typing and replaces every match", () => {
    const { view, code } = renderEditor({ script: { ...SCRIPT, code: "one two one" } });
    fireEvent.keyDown(view.contentDOM, { key: "h", keyCode: 72, ctrlKey: true });
    fireEvent.change(screen.getByLabelText("Find"), { target: { value: "one" } });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Replace"), { target: { value: "1" } });
    fireEvent.click(screen.getByText("Replace all"));
    expect(code()).toBe("1 two 1");
    fireEvent.keyDown(screen.getByLabelText("Find"), { key: "Escape", keyCode: 27 });
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });

  it("runs a command from the palette", () => {
    const { view, code } = renderEditor();
    fireEvent.keyDown(view.contentDOM, { key: "F1", keyCode: 112 });
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "toggle line comment" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(code()).toBe("// const a = 1;\n");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it.each([
    { opened: { filePath: "/library.ts", code: "library", readOnly: true }, saves: 1 },
    // The panel itself saves the script before it opens another one
    { opened: { filePath: "other", code: "other", readOnly: false }, saves: 0 },
  ])("saves only the newest text of the script once $opened.code is open", async (testCase) => {
    let answer!: (edits: []) => void;
    (mocks.language as ScriptLanguage).format = async () =>
      await new Promise((resolve) => {
        answer = resolve;
      });
    const { view, save, openScript, type } = renderEditor({ autoFormatOnSave: true });
    pressSave(view);
    type("later");
    openScript(testCase.opened);
    await act(async () => {
      answer([]);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(save.mock.calls).toEqual(Array(testCase.saves).fill(["const a = 1;\nlater"]));
  });

  it("opens the list of one command from that of another", () => {
    const { view, code } = renderEditor({ script: { ...SCRIPT, code: "one\ntwo\nthree" } });
    fireEvent.keyDown(view.contentDOM, { key: "F1", keyCode: 112 });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "go to line" } });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    const field = screen.getByRole("combobox");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(view.state.selection.main.head).toBe(4);
    expect(code()).toBe("one\ntwo\nthree");
  });

  it("completes nothing in a library", async () => {
    const completions = vi.spyOn(mocks.language as ScriptLanguage, "completions");
    const { view } = renderEditor({ script: { ...SCRIPT, code: "al", readOnly: true } });
    act(() => {
      view.dispatch({ selection: { anchor: 2 } });
    });
    fireEvent.keyDown(view.contentDOM, { key: " ", keyCode: 32, ctrlKey: true });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(completions).not.toHaveBeenCalled();
    expect(document.querySelector(".cm-tooltip-autocomplete")).toBeNull();
  });

  it("shows the current generated types and leaves those of the type checker alone", async () => {
    const { view, code } = renderEditor({
      script: { filePath: GENERATED_TYPES_PATH, code: "old", readOnly: true },
      typesLib: "export type A = 1;",
    });
    expect(code()).toBe("export type A = 1;");
    const setFile = vi.spyOn(mocks.language as ScriptLanguage, "setFile");
    fireEvent.keyDown(view.contentDOM, { key: "F12", keyCode: 123 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(setFile).not.toHaveBeenCalled();
  });

  it("takes over shorter code with Windows line ends", () => {
    const { view, openScript, code } = renderEditor();
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
    });
    openScript({ ...SCRIPT, code: "a\r\nb\r\nc" });
    expect(code()).toBe("a\nb\nc");
    expect(view.state.selection.main.head).toBe(5);
  });
});
