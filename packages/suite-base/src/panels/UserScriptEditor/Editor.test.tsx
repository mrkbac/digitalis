/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, render, waitFor } from "@testing-library/react";
import * as monacoApi from "monaco-editor/editor/editor.api.js";
import type { Mock } from "vitest";

import { DEFAULT_STUDIO_SCRIPT_PREFIX } from "@digitalis/suite-base/util/constants";

import "@testing-library/jest-dom/vitest";

import Editor from "./Editor";
import { Script } from "./script";

let mockOpenHandler:
  | ((
      input: { resource: { path: string }; options?: { selection?: unknown } },
      editor: unknown,
    ) => Promise<unknown>)
  | undefined = undefined;

vi.mock("monaco-editor/languages/definitions/typescript/register.js", () => ({}));

vi.mock("monaco-editor/languages/features/typescript/register.js", () => ({
  typescriptDefaults: {
    addExtraLib: vi.fn(() => ({ dispose: vi.fn() })),
    setEagerModelSync: vi.fn(),
    setDiagnosticsOptions: vi.fn(),
    setCompilerOptions: vi.fn(),
    getCompilerOptions: vi.fn(() => ({})),
  },
  javascriptDefaults: {
    setEagerModelSync: vi.fn(),
  },
}));

type MockModel = {
  uri: { path: string; toString: () => string };
  value: string;
  options: Record<string, unknown>;
  getValue: Mock<(...args: []) => string>;
  setValue: Mock<(...args: [string]) => void>;
  updateOptions: Mock<(...args: [Record<string, unknown>]) => void>;
};
vi.mock("monaco-editor/editor/editor.api.js", () => {
  const models = new Map<string, MockModel>();

  const createModel = (
    value: string,
    _language: string,
    uri: { path: string; toString: () => string },
  ) => {
    const model: MockModel = {
      uri,
      value,
      options: {},
      getValue: vi.fn(() => model.value),
      setValue: vi.fn((next) => {
        model.value = next;
      }),
      updateOptions: vi.fn((opts) => {
        model.options = { ...model.options, ...opts };
      }),
    };
    models.set(uri.path, model);
    return model;
  };

  const getModel = (uri: { path: string; toString: () => string }) => models.get(uri.path);

  return {
    editor: {
      defineTheme: vi.fn(),
      createModel: vi.fn(
        (value: string, language: string, uri: { path: string; toString: () => string }) =>
          createModel(value, language, uri),
      ),
      getModel: vi.fn((uri: { path: string; toString: () => string }) => getModel(uri)),
    },
    Uri: {
      parse: vi.fn((value: string) => ({
        path: new URL(value).pathname,
        toString: () => value,
      })),
    },
    KeyMod: { CtrlCmd: 1 },
    KeyCode: { KeyS: 55 },
    clearModels: () => {
      models.clear();
    },
    __getModels: () => models,
  };
});

vi.mock("monaco-editor/editor/browser/services/codeEditorService", () => ({
  ICodeEditorService: Symbol("ICodeEditorService"),
}));

vi.mock("monaco-editor/editor/standalone/browser/standaloneServices", () => ({
  StandaloneServices: {
    get: vi.fn(() => ({
      registerCodeEditorOpenHandler: vi.fn((handler) => {
        mockOpenHandler = handler;
        return { dispose: vi.fn() };
      }),
    })),
  },
}));

let mockOnChange: ((code: string) => void) | undefined;
let mockEditor: ReturnType<typeof createMockEditor> | undefined;

const createMockEditor = () => {
  const actions = new Map<string, { run: Mock }>();
  const formatAction = { run: vi.fn(async () => {}) };
  actions.set("editor.action.formatDocument", formatAction);
  let currentModel: MockModel | undefined;

  return {
    setModel: vi.fn((model: MockModel) => {
      currentModel = model;
    }),
    getModel: vi.fn(() => currentModel),
    addAction: vi.fn(({ id, run }: { id: string; run: () => Promise<void> | void }) => {
      actions.set(id, { run: vi.fn(run) });
    }),
    getAction: vi.fn((id: string) => actions.get(id)),
    setSelection: vi.fn(),
    revealRangeInCenter: vi.fn(),
    setPosition: vi.fn(),
    revealPositionInCenter: vi.fn(),
    layout: vi.fn(),
  };
};

vi.mock("./MonacoEditor", async () => {
  const mockMonacoApi = await import("monaco-editor/editor/editor.api.js");
  return {
    default: function MockMonacoEditor(props: {
      editorWillMount?: (monaco: unknown) => unknown;
      editorDidMount?: (editor: unknown, monaco: unknown) => void;
      onChange?: (code: string) => void;
    }) {
      mockOnChange = props.onChange;
      mockEditor = createMockEditor();
      props.editorWillMount?.(mockMonacoApi);
      props.editorDidMount?.(mockEditor, mockMonacoApi);
      return undefined;
    },
  };
});

vi.mock("@digitalis/theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ palette: { mode: "dark" } }),
}));

const userScriptProjectConfig = vi.hoisted(() => ({
  rosLib: { fileName: "ros-lib.d.ts" },
  declarations: [{ fileName: "types.d.ts", sourceCode: "// declarations" }],
  utilityFiles: [{ filePath: "/utility.ts", sourceCode: "export const util = 1;" }],
}));

vi.mock(
  "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/typescript/projectConfig",
  () => ({
    __esModule: true,
    getUserScriptProjectConfig: vi.fn(() => userScriptProjectConfig),
    __userScriptProjectConfig: userScriptProjectConfig,
  }),
);

// Tests

describe("Editor", () => {
  let baseScript: Script;
  const buildScript = (overrides: Partial<Script> = {}): Script => ({
    filePath: `${BasicBuilder.string()}.ts`,
    code: BasicBuilder.string(),
    readOnly: false,
    ...overrides,
  });

  const renderEditor = (props: Partial<React.ComponentProps<typeof Editor>> = {}) => {
    const {
      autoFormatOnSave = false,
      script = baseScript,
      setScriptCode = vi.fn(),
      save = vi.fn(),
      setScriptOverride = vi.fn(),
      rosLib = BasicBuilder.string(),
      typesLib = BasicBuilder.string(),
    } = props;

    return render(
      <Editor
        autoFormatOnSave={autoFormatOnSave}
        script={script}
        setScriptCode={setScriptCode}
        save={save}
        setScriptOverride={setScriptOverride}
        rosLib={rosLib}
        typesLib={typesLib}
      />,
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (monacoApi as unknown as { clearModels?: () => void }).clearModels?.();
    mockOnChange = undefined;
    mockEditor = undefined;
    mockOpenHandler = undefined;
    baseScript = buildScript();
    userScriptProjectConfig.rosLib = { fileName: "ros-lib.d.ts" };
    userScriptProjectConfig.declarations = [
      { fileName: "types.d.ts", sourceCode: "// declarations" },
    ];
    userScriptProjectConfig.utilityFiles = [
      { filePath: "/utility.ts", sourceCode: "export const util = 1;" },
    ];
  });

  it("Given auto-format is enabled When the save shortcut runs Then the editor formats and saves the script", async () => {
    const save = vi.fn();

    await act(async () => {
      renderEditor({ autoFormatOnSave: true, save });
    });

    await waitFor(() => {
      expect(mockEditor?.setModel).toHaveBeenCalled();
    });

    const saveAction = mockEditor?.getAction("ctrl-s");
    expect(saveAction).toBeDefined();

    await act(async () => {
      await saveAction?.run();
    });

    const formatAction = mockEditor?.getAction("editor.action.formatDocument");
    expect(formatAction?.run).toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(baseScript.code);
  });

  it.each([
    ["fails", async () => await Promise.reject(new Error("formatting failure"))],
    [
      "never answers",
      async () => {
        await new Promise<void>(() => {});
      },
    ],
  ])(
    "Given the formatter %s When the save shortcut runs Then the script is still saved",
    async (_case, format) => {
      vi.useFakeTimers();
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const save = vi.fn();
        renderEditor({ autoFormatOnSave: true, save });
        mockEditor?.getAction("editor.action.formatDocument")?.run.mockImplementation(format);

        const saving = mockEditor?.getAction("ctrl-s")?.run();
        await vi.runAllTimersAsync();
        await saving;

        expect(save).toHaveBeenCalledWith(baseScript.code);
        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      } finally {
        consoleErrorSpy.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it("Given a read-only script When the save shortcut runs Then saving and formatting are skipped", async () => {
    const save = vi.fn();
    const readOnlyScript = buildScript({ readOnly: true });

    await act(async () => {
      renderEditor({ autoFormatOnSave: true, save, script: readOnlyScript });
    });

    const saveAction = mockEditor?.getAction("ctrl-s");
    expect(saveAction).toBeDefined();

    const formatAction = mockEditor?.getAction("editor.action.formatDocument");

    await act(async () => {
      await saveAction?.run();
    });

    expect(formatAction?.run).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("Given a request to open another model When the open handler runs Then the script override is populated", async () => {
    const setScriptOverride = vi.fn();
    const typesLib = BasicBuilder.string();

    await act(async () => {
      renderEditor({ setScriptOverride, typesLib });
    });

    expect(mockOpenHandler).toBeTruthy();

    // Create another model the handler should route to the override hook.

    const otherTypeName = BasicBuilder.string();
    const otherUri = monacoApi.Uri.parse(`file:///node_modules/@types/${otherTypeName}.d.ts`);
    monacoApi.editor.createModel(`interface ${otherTypeName} {}`, "typescript", otherUri);

    await act(async () => {
      await mockOpenHandler?.(
        {
          resource: otherUri,
          options: {
            selection: {
              startLineNumber: BasicBuilder.number(),
              startColumn: BasicBuilder.number(),
            },
          },
        },
        undefined,
      );
    });

    expect(setScriptOverride).toHaveBeenCalledWith({
      filePath: otherUri.path,
      code: `interface ${otherTypeName} {}`,
      readOnly: true,
      selection: expect.objectContaining({
        startLineNumber: expect.any(Number),
        startColumn: expect.any(Number),
      }),
    });
  });

  it("Given a jump inside the current script When the open handler runs Then it navigates without overriding", async () => {
    const setScriptOverride = vi.fn();
    const selection = {
      startLineNumber: BasicBuilder.number(),
      startColumn: BasicBuilder.number(),
      endLineNumber: BasicBuilder.number(),
      endColumn: BasicBuilder.number(),
    };

    await act(async () => {
      renderEditor({ setScriptOverride });
    });

    expect(mockOpenHandler).toBeTruthy();

    const basename = baseScript.filePath.split("/").pop() ?? baseScript.filePath;
    const currentFileUri = monacoApi.Uri.parse(`file://${DEFAULT_STUDIO_SCRIPT_PREFIX}${basename}`);

    await act(async () => {
      await mockOpenHandler?.(
        { resource: currentFileUri, options: { selection } },
        mockEditor ?? undefined,
      );
    });

    expect(setScriptOverride).not.toHaveBeenCalled();
    expect(mockEditor?.setSelection).toHaveBeenCalledWith(selection);
    expect(mockEditor?.revealRangeInCenter).toHaveBeenCalled();
  });

  it("Given a position-only selection When the open handler runs Then it sets the position instead of a range", async () => {
    const setScriptOverride = vi.fn();
    const selection = {
      startLineNumber: BasicBuilder.number(),
      startColumn: BasicBuilder.number(),
    };

    await act(async () => {
      renderEditor({ setScriptOverride });
    });

    const basename = baseScript.filePath.split("/").pop() ?? baseScript.filePath;
    const currentFileUri = monacoApi.Uri.parse(`file://${DEFAULT_STUDIO_SCRIPT_PREFIX}${basename}`);

    await act(async () => {
      await mockOpenHandler?.(
        { resource: currentFileUri, options: { selection } },
        mockEditor ?? undefined,
      );
    });

    expect(setScriptOverride).not.toHaveBeenCalled();
    expect(mockEditor?.setPosition).toHaveBeenCalledWith({
      lineNumber: selection.startLineNumber,
      column: selection.startColumn,
    });
    expect(mockEditor?.revealPositionInCenter).toHaveBeenCalled();
  });

  it("Given an unknown model When the open handler runs Then the handler returns the current editor", async () => {
    await act(async () => {
      renderEditor();
    });

    const unknownUri = monacoApi.Uri.parse("file:///unknown/model.ts");
    const result = await mockOpenHandler?.(
      { resource: unknownUri, options: {} },
      mockEditor ?? undefined,
    );

    expect(result).toBe(mockEditor);
  });

  it("Given a preexisting model with stale code When the script loads Then the model is updated", async () => {
    const staleCode = BasicBuilder.string();
    const freshCode = BasicBuilder.string();
    const basename = `${BasicBuilder.string()}.ts`;
    const uri = monacoApi.Uri.parse(`file://${DEFAULT_STUDIO_SCRIPT_PREFIX}${basename}`);
    monacoApi.editor.createModel(staleCode, "typescript", uri);

    await act(async () => {
      renderEditor({ script: buildScript({ filePath: basename, code: freshCode }) });
    });

    const model = monacoApi.editor.getModel(uri);

    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(model?.setValue).toHaveBeenCalledWith(freshCode);
  });

  it("Given no script is provided When rendering Then nothing is rendered", () => {
    const { container } = render(
      <Editor
        autoFormatOnSave={false}
        script={undefined}
        setScriptCode={vi.fn()}
        save={vi.fn()}
        setScriptOverride={vi.fn()}
        rosLib={BasicBuilder.string()}
        typesLib={BasicBuilder.string()}
      />,
    );

    expect(container.childElementCount).toBe(0);
  });

  it("Given another script is opened When its model is created Then it is indented by 2 spaces", async () => {
    const { rerender } = renderEditor();
    const script = buildScript();
    rerender(
      <Editor
        autoFormatOnSave
        script={script}
        setScriptCode={vi.fn()}
        save={vi.fn()}
        setScriptOverride={vi.fn()}
        rosLib=""
        typesLib=""
      />,
    );

    const uri = monacoApi.Uri.parse(`file://${DEFAULT_STUDIO_SCRIPT_PREFIX}${script.filePath}`);
    const model = monacoApi.editor.getModel(uri) as unknown as MockModel;
    expect(model.options).toEqual({ tabSize: 2, insertSpaces: true });
  });

  it("Given the editor receives source changes When the onChange handler fires Then the latest setter is called with new code", async () => {
    const setScriptCode = vi.fn();

    await act(async () => {
      renderEditor({ setScriptCode });
    });

    expect(mockOnChange).toBeDefined();

    const updatedCode = BasicBuilder.string();
    act(() => {
      mockOnChange?.(updatedCode);
    });

    expect(setScriptCode).toHaveBeenCalledWith(updatedCode);
  });
});
