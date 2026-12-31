/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import "@testing-library/jest-dom/vitest";

import Panel from "@digitalis/suite-base/components/Panel";
import SettingsTreeEditor from "@digitalis/suite-base/components/SettingsTreeEditor";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelsActions } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { usePanelStateStore } from "@digitalis/suite-base/context/PanelStateContext";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { usePanelSettingsTreeUpdate } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import PanelSetup from "@digitalis/suite-base/test/PanelSetup";
import { SaveConfig } from "@digitalis/suite-base/types/panels";

type Config = { size: number; width: number; color: string };
const PANEL_ID = "Dummy!1";

const selectLayout = (state: LayoutState) => state.selectedLayout;

const panelConfigs = vi.fn();

function DummyPanel({ config, saveConfig }: { config: Config; saveConfig: SaveConfig<Config> }) {
  const updateSettingsTree = usePanelSettingsTreeUpdate();
  panelConfigs(config);
  useEffect(() => {
    updateSettingsTree({
      // Saves the config it was drawn with, so of two changes at once the second drops the first
      actionHandler: (action) => {
        if (action.action === "update") {
          saveConfig({ ...config, [action.payload.path[1]!]: action.payload.value });
        }
      },
      nodes: {
        general: {
          label: "General",
          fields: {
            size: { input: "number", label: "Size", value: config.size, max: 50, help: "-" },
            width: { input: "number", label: "Width", value: config.width, help: "-" },
            color: { input: "rgb", label: "Color", value: config.color, help: "-" },
          },
        },
      },
    });
  }, [config, saveConfig, updateSettingsTree]);
  return undefined;
}
const ConnectedPanel = Panel(
  Object.assign(DummyPanel, {
    panelType: "Dummy",
    defaultConfig: { size: 1, width: 2, color: "#000000" },
  }),
);

async function setup(config: Record<string, unknown> = {}, globalVariables: GlobalVariables = {}) {
  const actions: PanelsActions[] = [];
  let layoutActions!: ReturnType<typeof useCurrentLayoutActions>;
  let layout: LayoutState["selectedLayout"];
  function Sidebar() {
    layoutActions = useCurrentLayoutActions();
    layout = useCurrentLayoutSelector(selectLayout);
    const { setSelectedPanelIds } = useSelectedPanels();
    useEffect(() => {
      setSelectedPanelIds([PANEL_ID]);
    }, [setSelectedPanelIds]);
    const settings = usePanelStateStore((state) => state.settingsTrees[PANEL_ID]);
    return settings && <SettingsTreeEditor variant="panel" settings={settings} />;
  }
  render(
    <PanelSetup
      fixture={{ savedProps: { [PANEL_ID]: config }, globalVariables }}
      onLayoutAction={(action) => actions.push(action)}
    >
      <ConnectedPanel childId={PANEL_ID} />
      <Sidebar />
    </PanelSetup>,
  );
  // The parts for formulas load when they are needed
  await act(async () => {
    await import("@digitalis/suite-base/components/SettingsTreeEditor/ExpressionRow");
    await import("./ApplySettingExpressions");
  });
  return {
    actions,
    user: userEvent.setup(),
    config: () => layout?.data?.configById[PANEL_ID],
    variables: () => layout?.data?.globalVariables,
    setSize: (size: number) => {
      act(() => {
        layoutActions.savePanelConfigs({ configs: [{ id: PANEL_ID, config: { size } }] });
      });
    },
    setLinks: (settingExpressions: unknown[]) => {
      act(() => {
        layoutActions.savePanelConfigs({
          configs: [{ id: PANEL_ID, config: { settingExpressions } }],
        });
      });
    },
    setVariable: (variables: GlobalVariables) => {
      act(() => {
        layoutActions.setGlobalVariables(variables);
      });
    },
  };
}

const link = (field: string, expression: string) => ({ path: ["general", field], expression });

describe("settings linked to variables", () => {
  beforeEach(() => {
    panelConfigs.mockClear();
  });

  it("follows a variable, and the panel only sees plain values", async () => {
    const { config, setVariable, actions } = await setup(
      { settingExpressions: [link("size", "$d / 2"), link("width", "$d")] },
      { d: 10 },
    );
    expect(config()).toMatchObject({ size: 5, width: 10 });

    actions.length = 0;
    setVariable({ d: 30 });
    expect(config()).toMatchObject({ size: 15, width: 30 });
    expect(panelConfigs).toHaveBeenLastCalledWith({ size: 15, width: 30, color: "#000000" });
    // One undo step with the variable
    const saves = actions.filter((action) => action.type === "SAVE_PANEL_CONFIGS");
    expect(saves.length).toBeGreaterThan(0);
    expect(saves.every((action) => action.payload.isFollowUp === true)).toBe(true);
  });

  it("makes a setting changed by key right after a variable an undo step of its own", async () => {
    const { config, setVariable, actions, user } = await setup(
      { settingExpressions: [link("size", "$d")] },
      { d: 10 },
    );
    const width = screen.getByDisplayValue("2");
    act(() => {
      width.focus();
    });
    setVariable({ d: 30 });
    actions.length = 0;
    await user.keyboard("7{Enter}");
    expect(config()?.width).not.toBe(2);
    const saves = actions.filter((action) => action.type === "SAVE_PANEL_CONFIGS");
    expect(saves.length).toBeGreaterThan(0);
    expect(saves.some((action) => action.payload.isFollowUp === true)).toBe(false);
  });

  it("keeps the last value and says why while the variable is missing or wrong", async () => {
    const { config, setVariable } = await setup(
      { settingExpressions: [link("size", "$d")] },
      { d: 10, other: 1 },
    );
    setVariable({ d: undefined });
    expect(config()).toMatchObject({ size: 10 });
    expect(screen.getByTestId("FieldEditor-caption")).toHaveTextContent("There is no variable $d");
    setVariable({ d: "fast" });
    expect(config()).toMatchObject({ size: 10 });
    expect(screen.getByTestId("FieldEditor-caption")).toHaveTextContent("$d is not a number");
    setVariable({ d: 12 });
    expect(config()).toMatchObject({ size: 12 });
    expect(screen.queryByTestId("FieldEditor-caption")).not.toBeInTheDocument();
  });

  it("creates a variable by typing it into a number field", async () => {
    const { user, config, variables } = await setup();
    await user.click(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("$d = 20");
    expect(screen.getByTestId("FieldEditor-caption")).toHaveTextContent("Creates $d");
    expect(variables()).toEqual({});
    await user.keyboard("{Enter}");

    expect(variables()).toEqual({ d: 20 });
    expect(config()).toMatchObject({ size: 20, settingExpressions: [link("size", "$d")] });
    expect(screen.getByRole("combobox", { name: "Size" })).toHaveValue("$d");
  });

  it("goes on calculating with the number in the field", async () => {
    const { user, config } = await setup({ size: 20 });
    await user.click(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("/8{Enter}");
    expect(config()).toMatchObject({ size: 2.5 });
    expect(config()).not.toHaveProperty("settingExpressions");
    expect(screen.getByRole("spinbutton", { name: "Size" })).toHaveValue(2.5);
  });

  it("keeps the focus in the field when the formula was only a number", async () => {
    const { user } = await setup({ size: 20 });
    await user.click(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("/8{Enter}");
    expect(screen.getByRole("spinbutton", { name: "Size" })).toHaveFocus();
  });

  it("keeps a sign or sum typed before the variable", async () => {
    const { user, config } = await setup({ size: 20, width: 1 }, { d: 10 });
    await user.clear(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("-$d{Enter}");
    expect(config()).toMatchObject({ size: -10, settingExpressions: [link("size", "-$d")] });
    await user.clear(screen.getByRole("spinbutton", { name: "Width" }));
    await user.keyboard("20+$d{Enter}");
    expect(config()).toMatchObject({ width: 30 });
  });

  it.each(["+5", "-5"])("calculates with the number in the field and %s", async (text) => {
    const { user, config } = await setup({ size: 20 });
    await user.click(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard(`${text}{Enter}`);
    expect(config()).toMatchObject({ size: 20 + Number(text) });
  });

  it("takes a pasted sum, and a pasted number as before", async () => {
    const { user, config } = await setup({ size: 1, width: 1 });
    await user.clear(screen.getByRole("spinbutton", { name: "Size" }));
    await user.paste("30-5");
    await user.keyboard("{Enter}");
    expect(config()).toMatchObject({ size: 25 });
    await user.clear(screen.getByRole("spinbutton", { name: "Width" }));
    await user.paste("-5");
    expect(config()).toMatchObject({ width: -5 });
  });

  it("applies a new formula with the same value after the panel changed the setting", async () => {
    const { config, setLinks, setSize } = await setup(
      { settingExpressions: [link("size", "$d")] },
      { d: 10, e: 10 },
    );
    setSize(7);
    expect(config()).toMatchObject({ size: 7 });
    setLinks([link("size", "$e")]);
    expect(config()).toMatchObject({ size: 10 });
  });

  it("tells a screen reader what is wrong", async () => {
    await setup({ settingExpressions: [link("size", "$gone")] });
    const input = screen.getByRole("combobox", { name: "Size" });
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription("There is no variable $gone");
  });

  it.each(["20+5", "30-5", "50/2"])("calculates %s", async (text) => {
    const { user, config } = await setup();
    await user.clear(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard(`${text}{Enter}`);
    expect(config()).toMatchObject({ size: 25 });
  });

  it("doesn't take the focus when a link goes away later", async () => {
    const { user, setLinks } = await setup({}, { d: 10 });
    await user.click(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("$d{Enter}");
    expect(screen.getByRole("combobox", { name: "Size" })).toHaveFocus();
    await user.click(document.body);
    setLinks([]);
    expect(screen.getByRole("spinbutton", { name: "Size" })).not.toHaveFocus();
  });

  it("takes a name without $ after an erased number", async () => {
    const { user, config } = await setup({}, { d: 10 });
    await user.clear(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("5{Backspace}d{Enter}");
    expect(config()).toMatchObject({ size: 10 });
  });

  it("takes no letters after a number", async () => {
    const { user, config } = await setup({}, { d: 10 });
    await user.clear(screen.getByRole("spinbutton", { name: "Size" }));
    await user.keyboard("5px");
    expect(screen.getByRole("spinbutton", { name: "Size" })).toHaveValue(5);
    expect(config()).toMatchObject({ size: 5 });
  });

  it("links a color", async () => {
    const { user, config, setVariable } = await setup({}, { d: 3, tint: "#ff8800" });
    await user.click(screen.getByRole("textbox", { name: "Color" }));
    await user.keyboard("$tint{Enter}");
    expect(config()).toMatchObject({ color: "#ff8800" });
    setVariable({ tint: "blue" });
    expect(config()).toMatchObject({ color: "#0000ff" });
  });

  it("unlinks one field with a number typed over the formula", async () => {
    const { user, config, variables } = await setup(
      { settingExpressions: [link("size", "$d"), link("width", "$d")] },
      { d: 10 },
    );
    const input = screen.getByRole("combobox", { name: "Size" });
    await user.clear(input);
    await user.type(input, "7{Enter}");
    expect(variables()).toEqual({ d: 10 });
    expect(config()).toMatchObject({
      size: 7,
      width: 10,
      settingExpressions: [link("width", "$d")],
    });
  });

  it("unlinks with the button and keeps the value, then links again", async () => {
    const { user, config } = await setup({ settingExpressions: [link("size", "$d")] }, { d: 10 });
    await user.click(screen.getByTitle("Unlink, keep the value"));
    expect(config()).toMatchObject({ size: 10, settingExpressions: [] });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Size" }), { target: { value: "3" } });
    expect(config()).toMatchObject({ size: 3 });

    await user.click(screen.getAllByTitle("Use a variable or formula")[0]!);
    await user.keyboard("$d{Enter}");
    expect(config()).toMatchObject({ size: 10 });
  });

  it("keeps a wrong formula in the field, and Escape brings the old one back", async () => {
    const { user, config } = await setup({ settingExpressions: [link("size", "$d")] }, { d: 10 });
    const input = screen.getByRole("combobox", { name: "Size" });
    await user.type(input, " /{Enter}");
    expect(screen.getByTestId("FieldEditor-caption")).toHaveTextContent("not finished");
    expect(input).toHaveValue("$d /");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("$d");
    expect(config()).toMatchObject({ settingExpressions: [link("size", "$d")] });
  });

  it("stops at the limits of the field", async () => {
    const { config } = await setup({ settingExpressions: [link("size", "$d")] }, { d: 1000 });
    expect(config()).toMatchObject({ size: 50 });
  });
});
