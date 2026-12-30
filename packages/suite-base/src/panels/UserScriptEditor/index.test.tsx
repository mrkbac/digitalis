/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentProps, useLayoutEffect, useState } from "react";
import "@testing-library/jest-dom/vitest";

import { PanelRemounter } from "@digitalis/suite-base/components/PanelRemounter";
import {
  type LayoutID,
  type LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import PanelSetup from "@digitalis/suite-base/test/PanelSetup";
import type { UserScripts } from "@digitalis/suite-base/types/panels";

import type Editor from "./Editor";
import UserScriptEditor from "./index";

type EditorProps = ComponentProps<typeof Editor>;

const mocks = vi.hoisted(() => ({
  /** What the loaded editor does to save. Without it, the editor is still loading. */
  editorSave: undefined as ((save: EditorProps["save"]) => void) | undefined,
}));

vi.mock("./Editor", () => ({
  default: function MockEditor({ script, setScriptCode, save, saveRef }: EditorProps) {
    useLayoutEffect(() => {
      if (saveRef) {
        saveRef.current = mocks.editorSave && (() => mocks.editorSave?.(save));
      }
    });
    return (
      <textarea
        aria-label="Code"
        readOnly={script?.readOnly}
        value={script?.code ?? ""}
        onChange={(event) => {
          setScriptCode(event.target.value);
        }}
      />
    );
  },
}));

beforeEach(() => {
  // The resizable panels need sizes, which jsdom lacks
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public observe() {}
      public unobserve() {}
      public disconnect() {}
    },
  );
});

afterEach(() => {
  mocks.editorSave = undefined;
  vi.unstubAllGlobals();
});

const SCRIPTS: UserScripts = {
  one: { name: "speed", sourceCode: "speed code" },
  two: { name: "battery", sourceCode: "battery code" },
};

const selectScripts = (state: LayoutState) => state.selectedLayout?.data?.userNodes;

type LayoutChange = {
  id?: string;
  userNodes?: UserScripts;
  panelConfig?: Record<string, unknown>;
  loading?: boolean;
  externalEdit?: boolean;
};

/** Like a panel that adds its defaults to the config that a revert brought back. */
function OtherPanel() {
  const { getCurrentLayoutState, savePanelConfigs } = useCurrentLayoutActions();
  useLayoutEffect(() => {
    if (getCurrentLayoutState().selectedLayout?.externalEdit === true) {
      savePanelConfigs({ configs: [{ id: "Other!a", config: { filled: true } }] });
    }
  });
  return undefined;
}

async function setup(scripts: UserScripts, config: { selectedNodeId?: string } = {}) {
  let saved!: UserScripts;
  let setScripts!: (scripts: Partial<UserScripts>) => void;
  let setLayout!: (layout: LayoutChange) => void;
  function Panel() {
    const actions = useCurrentLayoutActions();
    const { setUserScripts, getCurrentLayoutState } = actions;
    const { setCurrentLayout } = actions as unknown as {
      setCurrentLayout: (layout: LayoutState["selectedLayout"]) => void;
    };
    setScripts = setUserScripts;
    setLayout = ({ id, userNodes, panelConfig, ...changed }) => {
      const old = getCurrentLayoutState().selectedLayout!;
      setCurrentLayout({
        id: (id ?? old.id) as LayoutID,
        data: {
          ...old.data!,
          ...(userNodes && { userNodes }),
          ...(panelConfig && {
            configById: { ...old.data!.configById, "NodePlayground!a": panelConfig },
          }),
        },
        ...changed,
      });
    };
    saved = useCurrentLayoutSelector(selectScripts) ?? {};
    const [isReady, setIsReady] = useState(false);
    useLayoutEffect(() => {
      setUserScripts(scripts);
      setIsReady(true);
    }, [setUserScripts]);
    return isReady ? (
      <>
        <OtherPanel />
        <PanelRemounter id="NodePlayground!a">
          <UserScriptEditor childId="NodePlayground!a" />
        </PanelRemounter>
      </>
    ) : undefined;
  }
  // The code is loaded lazily
  await act(async () => {
    render(
      <PanelSetup fixture={{ savedProps: { "NodePlayground!a": config } }}>
        <Panel />
      </PanelSetup>,
    );
  });
  return {
    saved: () => saved,
    setLayout: (changed: LayoutChange) => {
      act(() => {
        setLayout(changed);
      });
    },
    setScripts: (changed: Partial<UserScripts>) => {
      act(() => {
        setScripts(changed);
      });
    },
  };
}

const code = () => screen.getByLabelText<HTMLTextAreaElement>("Code");
const edit = (value: string) => fireEvent.change(code(), { target: { value } });
const scriptButton = () => screen.getByTestId("script-menu-button");
const pick = async (name: string) => {
  const item = await screen.findByRole("menuitem", { name });
  // The code of the first script is loaded lazily
  await act(async () => {
    fireEvent.click(item);
  });
};

describe("UserScriptEditor", () => {
  it("creates the first script from a template", async () => {
    const { saved } = await setup({});
    expect(screen.queryByLabelText("Code")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New script" }));
    await pick("Empty scriptOnly what every script needs");

    expect(scriptButton()).toHaveTextContent("Script 1");
    expect(Object.values(saved())).toEqual([
      { name: "Script 1", sourceCode: expect.stringContaining("export default") as string },
    ]);
  });

  it("gives a new script a free name", async () => {
    await setup({ one: { name: "Script 1", sourceCode: "a" } });

    fireEvent.click(screen.getByRole("button", { name: "New script" }));
    await pick("Empty scriptOnly what every script needs");

    expect(scriptButton()).toHaveTextContent("Script 2");
  });

  it.each([undefined, "deleted elsewhere"])(
    "opens the first script when the selected one is %s",
    async (selectedNodeId) => {
      await setup(SCRIPTS, { selectedNodeId });

      expect(scriptButton()).toHaveTextContent("speed");
      expect(code()).toHaveValue("speed code");
    },
  );

  it("saves with its button", async () => {
    const { saved } = await setup(SCRIPTS);
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();

    edit("faster");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(saved().one).toEqual({ name: "speed", sourceCode: "faster" });
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();
  });

  it("saves the edits with its button while a helper file shows", async () => {
    const { saved } = await setup(SCRIPTS);
    edit("faster");
    fireEvent.click(scriptButton());
    await pick("Helper files");
    await pick("readers.ts");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(saved().one?.sourceCode).toBe("faster");
    expect(scriptButton()).toHaveTextContent("readers.ts");
  });

  it("saves the edits when another script is opened, also from a helper file", async () => {
    const { saved } = await setup(SCRIPTS);
    edit("faster");
    fireEvent.click(scriptButton());
    await pick("Helper files");
    await pick("readers.ts");
    expect(scriptButton()).toHaveTextContent("readers.tsRead-only");
    expect(code()).toHaveAttribute("readonly");

    fireEvent.click(scriptButton());
    await pick("battery");

    expect(code()).toHaveValue("battery code");
    expect(saved().one?.sourceCode).toBe("faster");
  });

  it("saves a cleared script when another one is opened", async () => {
    const { saved } = await setup(SCRIPTS);
    edit("");

    fireEvent.click(scriptButton());
    await pick("battery");

    expect(saved().one?.sourceCode).toBe("");
  });

  it("saves through the editor once it is loaded", async () => {
    mocks.editorSave = (save) => {
      save("faster, formatted");
    };
    const { saved } = await setup(SCRIPTS);
    edit("faster");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(saved().one?.sourceCode).toBe("faster, formatted");
  });

  it("goes back from a helper file to the unsaved edits", async () => {
    await setup(SCRIPTS);
    edit("faster");
    for (const goBack of [
      () => fireEvent.click(screen.getByRole("button", { name: "Go back" })),
      async () => {
        fireEvent.click(scriptButton());
        await pick("speed");
      },
    ]) {
      fireEvent.click(scriptButton());
      await pick("Helper files");
      await pick("readers.ts");

      await goBack();

      expect(code()).toHaveValue("faster");
      expect(scriptButton()).toHaveTextContent("speed");
    }
  });

  it("shows the types of the opened data source", async () => {
    await setup(SCRIPTS);

    fireEvent.click(scriptButton());
    await pick("Helper files");
    await pick("generatedTypes.ts");

    expect(code().value).toContain("generated from the current data source");
  });

  it("renames the script and keeps its edits", async () => {
    const { saved } = await setup(SCRIPTS);
    edit("faster");
    const rename = async (name: string, key: string) => {
      fireEvent.click(scriptButton());
      await pick("Rename");
      const field = screen.getByLabelText("Script name");
      fireEvent.change(field, { target: { value: name } });
      fireEvent.keyDown(field, { key });
    };

    await rename("robot", "Escape");
    expect(scriptButton()).toHaveTextContent("speed");
    expect(scriptButton()).toHaveFocus();

    await rename(" ", "Enter");
    expect(scriptButton()).toHaveTextContent("speed");

    await rename("robot", "Enter");
    expect(scriptButton()).toHaveTextContent("robot");
    expect(saved().one).toEqual({ name: "robot", sourceCode: "faster" });
    expect(code()).toHaveValue("faster");
  });

  it("saves the edits when a deleted script comes back and is selected again", async () => {
    const { saved, setScripts } = await setup(SCRIPTS, { selectedNodeId: "two" });
    fireEvent.click(scriptButton());
    await pick("Rename");
    setScripts({ two: undefined });
    expect(screen.queryByLabelText("Script name")).not.toBeInTheDocument();
    edit("faster");

    setScripts({ two: SCRIPTS.two });

    expect(code()).toHaveValue("battery code");
    expect(screen.queryByLabelText("Script name")).not.toBeInTheDocument();
    expect(saved().one?.sourceCode).toBe("faster");
  });

  it("keeps unsaved edits when another panel saves or renames the script", async () => {
    const { saved, setScripts } = await setup(SCRIPTS);
    setScripts({ one: { name: "speed", sourceCode: "saved elsewhere" } });
    expect(code()).toHaveValue("saved elsewhere");

    edit("faster");
    setScripts({ one: { name: "robot", sourceCode: "saved elsewhere again" } });
    setScripts({ one: { name: "robot", sourceCode: "and again" } });
    expect(code()).toHaveValue("faster");
    expect(scriptButton()).toHaveTextContent("robot");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saved().one).toEqual({ name: "robot", sourceCode: "faster" });

    setScripts({ one: { name: "robot", sourceCode: "saved elsewhere" } });
    expect(code()).toHaveValue("saved elsewhere");
  });

  it("keeps the edits out of a copy of the layout", async () => {
    const { saved, setLayout } = await setup(SCRIPTS);
    edit("faster");
    // It has the same ids of the panel and the scripts, and shows another script first
    const copy = { two: SCRIPTS.two!, one: { name: "speed", sourceCode: "copy" } };

    setLayout({ id: "copy", loading: true });
    edit("typed while it loads");
    setLayout({ id: "copy", userNodes: copy, externalEdit: true });
    expect(code()).toHaveValue("battery code");
    fireEvent.click(scriptButton());
    await pick("speed");

    expect(code()).toHaveValue("copy");
    expect(saved()).toEqual(copy);
  });

  it("keeps the edits below a helper file when another panel saves the script", async () => {
    const { setScripts } = await setup(SCRIPTS);
    edit("faster");
    fireEvent.click(scriptButton());
    await pick("Helper files");
    await pick("readers.ts");

    setScripts({ one: { name: "speed", sourceCode: "saved elsewhere" } });
    expect(scriptButton()).toHaveTextContent("readers.ts");
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));

    expect(code()).toHaveValue("faster");
  });

  it("drops the edits when the layout is reverted", async () => {
    const { saved, setLayout } = await setup(SCRIPTS);
    edit("faster");

    const reverted = { ...SCRIPTS, one: { name: "speed", sourceCode: "reverted" } };
    setLayout({ userNodes: reverted, externalEdit: true });
    expect(code()).toHaveValue("reverted");
    fireEvent.click(scriptButton());
    await pick("battery");

    expect(saved()).toEqual(reverted);
  });

  it.each(["reverted", "speed code"])(
    "drops the edits when the revert to %j also changes the panel's settings",
    async (sourceCode) => {
      const { saved, setLayout } = await setup(SCRIPTS);
      edit("faster");

      const reverted = { ...SCRIPTS, one: { name: "speed", sourceCode } };
      setLayout({
        userNodes: reverted,
        panelConfig: { autoFormatOnSave: true },
        externalEdit: true,
      });

      expect(code()).toHaveValue(sourceCode);
      expect(saved()).toEqual(reverted);
    },
  );

  it("keeps the edits when only a change of the panel's settings is undone", async () => {
    const { saved, setLayout } = await setup(SCRIPTS);
    edit("faster");

    setLayout({ panelConfig: { autoFormatOnSave: true }, externalEdit: true });

    expect(code()).toHaveValue("faster");
    expect(saved().one?.sourceCode).toBe("faster");
  });

  it("asks before it deletes a script, then opens another one", async () => {
    const { saved } = await setup(SCRIPTS, { selectedNodeId: "two" });
    const askToDelete = async () => {
      fireEvent.click(scriptButton());
      await pick("Delete");
      await screen.findByText("Delete the script “battery”?");
    };

    await askToDelete();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByText("Delete the script “battery”?")).not.toBeInTheDocument();
    });
    expect(Object.keys(saved())).toEqual(["one", "two"]);

    await askToDelete();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(code()).toHaveValue("speed code");
    });
    expect(Object.keys(saved())).toEqual(["one"]);
  });
});
