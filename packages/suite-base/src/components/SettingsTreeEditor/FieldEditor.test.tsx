/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mock } from "vitest";
import "@testing-library/jest-dom/vitest";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { FieldEditor } from "@digitalis/suite-base/components/SettingsTreeEditor/FieldEditor";
import { FieldEditorProps } from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

vi.mock("@digitalis/suite-base/hooks/useGlobalVariables");

vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useDataSourceInfo: () => ({
    datatypes: new Map(),
    topics: [],
  }),
  useMessageReducer: () => undefined,
}));

describe("FieldEditor", () => {
  const label = BasicBuilder.string();

  const renderComponent = async (overrides: Partial<FieldEditorProps> = {}) => {
    const defaultProps: FieldEditorProps = {
      actionHandler: vi.fn(),
      path: ["root"],
      field: { input: "string", label },
      ...overrides,
    };

    const ui: React.ReactElement = (
      <FieldEditor
        actionHandler={defaultProps.actionHandler}
        path={defaultProps.path}
        field={defaultProps.field}
      />
    );

    return {
      ...render(ui),
      user: userEvent.setup(),
      props: defaultProps,
    };
  };

  beforeEach(() => {
    vi.resetAllMocks();

    (useGlobalVariables as Mock).mockReturnValue({
      globalVariables: new Map(),
      setGlobalVariables: vi.fn(),
      overwriteGlobalVariables: vi.fn(),
    });
  });

  it.each<[string, FieldEditorProps["field"]]>([
    ["textbox", { input: "string", label }],
    ["textbox", { input: "multiline-string", label }],
    ["textbox", { input: "rgb", label, value: "#ff0000" }],
    ["spinbutton", { input: "number", label, value: 1 }],
    ["combobox", { input: "autocomplete", label, items: [] }],
    ["combobox", { input: "select", label, options: [] }],
    ["group", { input: "boolean", label }],
    ["slider", { input: "slider", label, value: 1, min: 0, max: 2 }],
  ])("names the %s of a field after its label", async (role, field) => {
    await renderComponent({ field });
    expect(screen.getByRole(role, { name: label })).toBeInTheDocument();
  });

  it("names the inputs of a vector after the label and the axis", async () => {
    await renderComponent({ field: { input: "vec3", label, value: [1, 2, 3] } });
    expect(screen.getByRole("spinbutton", { name: `${label} y` })).toHaveValue(2);
  });

  it("renders a text input and triggers update action when value changes", async () => {
    const input = "string";
    const tooltip = BasicBuilder.string();
    const error = BasicBuilder.string();

    const { props } = await renderComponent({
      field: { input, label, tooltip, error },
    });

    fireEvent.click(screen.getByTestId("FieldEditor-TextField"));
    const inputField = screen.getByRole("textbox");
    const newValue = BasicBuilder.string();
    fireEvent.change(inputField, { target: { value: newValue } });

    expect(props.actionHandler).toHaveBeenCalledWith({
      action: "update",
      payload: {
        path: props.path,
        input: "string",
        value: newValue,
      },
    });
  });

  it("renders a number input and triggers update action when value changes", async () => {
    const input = "number";

    const { props } = await renderComponent({
      field: { input, label },
    });

    fireEvent.click(screen.getByTestId("FieldEditor-NumberInput"));
    const inputField = screen.getByRole("spinbutton");
    const newValue = BasicBuilder.number();
    fireEvent.change(inputField, { target: { value: newValue } });

    expect(props.actionHandler).toHaveBeenCalledWith({
      action: "update",
      payload: {
        path: props.path,
        input: "number",
        value: newValue,
      },
    });
  });

  describe("Autocomplete", () => {
    const items = BasicBuilder.strings({ count: 3 });
    it("should render an Autocomplete component", async () => {
      const input = "autocomplete";

      await renderComponent({
        field: { input, label, items, value: "string" },
      });

      const combobox = screen.getByRole("combobox");
      await userEvent.click(combobox);

      expect(screen.getByTestId("FieldEditor-Autocomplete")).toBeInTheDocument();
      expect(await screen.findByText(items[0]!)).toBeInTheDocument();
    });

    it("should update value in Autocomplete component", async () => {
      const input = "autocomplete";

      const { props } = await renderComponent({
        field: { input, label, items, value: "string" },
      });

      const combobox = screen.getByRole("combobox");
      await userEvent.click(combobox);
      await userEvent.click(screen.getByText(items[1]!));

      expect(combobox).toHaveValue(items[1]);
      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "autocomplete",
          value: items[1],
        },
      });
    });
  });

  describe("Autocomplete with topics", () => {
    const coloredTexts = (element: Element) =>
      [...element.querySelectorAll<HTMLElement>("span[style*=color]")].map((el) => el.textContent);

    it("colors the chosen topic and the listed ones, but not other items", async () => {
      const { user } = await renderComponent({
        field: {
          input: "autocomplete",
          label,
          items: ["/lidar/points", "sensor_msgs/Image"],
          value: "/camera/image",
        },
      });

      expect(coloredTexts(screen.getByTestId("FieldEditor-Autocomplete"))).toEqual([
        "camera",
        "image",
      ]);

      await user.click(screen.getByRole("combobox"));
      expect(coloredTexts(screen.getByRole("option", { name: "/lidar/points" }))).toEqual([
        "lidar",
        "points",
      ]);
      expect(coloredTexts(screen.getByRole("option", { name: "sensor_msgs/Image" }))).toEqual([]);
    });

    it("leaves a chosen schema plain", async () => {
      await renderComponent({
        field: { input: "autocomplete", label, items: [], value: "sensor_msgs/Image" },
      });

      expect(coloredTexts(screen.getByTestId("FieldEditor-Autocomplete"))).toEqual([]);
      expect(screen.getByRole("combobox")).toHaveValue("sensor_msgs/Image");
    });
  });

  describe("select with allowCustomValue (topic picker)", () => {
    const options = [
      { label: "None", value: undefined },
      { label: "/camera/image/compressed", value: "/camera/image/compressed" },
      { label: "/lidar/points", value: "/lidar/points" },
    ];
    const field = { input: "select", label, options, allowCustomValue: true } as const;

    it("filters options by case-insensitive substring", async () => {
      const { user } = await renderComponent({ field });

      await user.type(screen.getByRole("combobox"), "IMAGE");

      expect(screen.getByRole("option", { name: "/camera/image/compressed" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "/lidar/points" })).not.toBeInTheDocument();
    });

    it("commits a typed topic that isn't listed on Enter and on blur", async () => {
      const { user, props } = await renderComponent({ field });
      const combobox = screen.getByRole("combobox");

      await user.type(combobox, "/camera/image/compressed/throttled{Enter}");
      expect(props.actionHandler).toHaveBeenLastCalledWith({
        action: "update",
        payload: { path: props.path, input: "select", value: "/camera/image/compressed/throttled" },
      });

      await user.clear(combobox);
      await user.type(combobox, "/not/yet/publishing");
      await user.tab();
      expect(props.actionHandler).toHaveBeenLastCalledWith({
        action: "update",
        payload: { path: props.path, input: "select", value: "/not/yet/publishing" },
      });
    });

    it("shows a value that isn't in the options and maps typed labels to their value", async () => {
      const { user, props } = await renderComponent({
        field: { ...field, value: "/not/listed" },
      });
      const combobox = screen.getByRole("combobox");
      expect(combobox).toHaveValue("/not/listed");

      await user.clear(combobox);
      await user.type(combobox, "None{Enter}");
      expect(props.actionHandler).toHaveBeenLastCalledWith({
        action: "update",
        payload: { path: props.path, input: "select", value: undefined },
      });
    });

    it.each([
      ["/lidar/points", ["lidar", "points"]],
      ["/not/listed", ["not", "listed"]],
      ["unslashed", ["unslashed"]],
      [undefined, []], // shows the label "None"
    ])("colors the chosen topic %s like in the list", async (value, segments) => {
      await renderComponent({ field: { ...field, value } });
      const combobox = screen.getByRole("combobox");
      const overlay = combobox.nextElementSibling!;

      const colored = [...overlay.querySelectorAll("span[style]")].map((el) => el.textContent);
      expect(colored).toEqual(segments);
      expect(combobox).toHaveValue(value ?? "None");
    });

    it("does not color a search text", async () => {
      const { user } = await renderComponent({ field });
      const combobox = screen.getByRole("combobox");

      await user.type(combobox, "compressed camera");

      expect(combobox.nextElementSibling?.querySelector("span[style]") ?? null).toBeNull();
    });

    it("shows whole topic names and matches every word of the query", async () => {
      const { user } = await renderComponent({ field });

      await user.type(screen.getByRole("combobox"), "compressed CAMERA");

      expect(screen.getByRole("option", { name: "/camera/image/compressed" })).toHaveTextContent(
        /^\/camera\/image\/compressed$/,
      );
      expect(screen.queryByRole("option", { name: "/lidar/points" })).not.toBeInTheDocument();
    });

    it("shows a recording's topic rates and keeps room for an image topic's frame", async () => {
      const user = userEvent.setup();
      render(
        <MockMessagePipelineProvider
          capabilities={[PLAYER_CAPABILITIES.playbackControl]}
          topics={[
            { name: "/camera/image/compressed", schemaName: "sensor_msgs/msg/CompressedImage" },
            { name: "/lidar/points", schemaName: "sensor_msgs/msg/PointCloud2" },
          ]}
          startTime={{ sec: 0, nsec: 0 }}
          endTime={{ sec: 10, nsec: 0 }}
          topicStats={
            new Map([
              [
                "/camera/image/compressed",
                {
                  numMessages: 301,
                  firstMessageTime: { sec: 0, nsec: 0 },
                  lastMessageTime: { sec: 10, nsec: 0 },
                },
              ],
              ["/lidar/points", { numMessages: 5 }],
            ])
          }
        >
          <FieldEditor actionHandler={vi.fn()} path={["root"]} field={field} />
        </MockMessagePipelineProvider>,
      );
      await user.click(screen.getByRole("combobox"));

      const image = screen.getByRole("option", { name: /^\/camera\/image\/compressed/ });
      // The rates load with the open list
      await waitFor(() => {
        expect(image).toHaveTextContent(/30 Hz$/);
      });
      expect(image.querySelector("span:empty")).toBeInTheDocument();
      const lidar = screen.getByRole("option", { name: /^\/lidar\/points/ });
      expect(lidar).toHaveTextContent(/0\.5 Hz$/);
      expect(lidar.querySelector("span:empty")).not.toBeInTheDocument();
    });

    it("keeps the open list's scroll position when the tree rebuilds its options", async () => {
      const selected = { ...field, value: "/camera/image/compressed" };
      const { user, props, rerender } = await renderComponent({ field: selected });
      await user.click(screen.getByRole("combobox"));
      const listbox = screen.getByRole("listbox");
      // jsdom has no layout: fake an overflowing list scrolled 100px past the selected (first) topic.
      Object.defineProperty(listbox, "scrollHeight", { value: 1000 });
      Object.defineProperty(listbox, "clientHeight", { value: 200 });
      listbox.scrollTop = 100;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        // height 0 matches jsdom's offsetHeight, so the field sees an unscaled list
        return {
          top: this.getAttribute("aria-selected") === "true" ? -100 : 0,
          height: 0,
        } as DOMRect;
      });

      // Same options, new objects: what every settings tree update produces.
      rerender(
        <FieldEditor
          actionHandler={props.actionHandler}
          path={props.path}
          field={{ ...selected, options: options.map((option) => ({ ...option })) }}
        />,
      );

      expect(listbox.scrollTop).toBe(100);
    });
  });

  describe("ToggleButtonGroup - toggle input type", () => {
    const options = BasicBuilder.strings({ count: 2 });
    it("should render ToggleButtonGroup component", async () => {
      const input = "toggle";

      await renderComponent({
        field: { input, label, options },
      });

      const toggleButtonOption1 = screen.getByRole("button", { name: options[0] });
      const toggleButtonOption2 = screen.getByRole("button", { name: options[1] });

      expect(screen.getByTestId("FieldEditor-ToggleButtonGroup-toggle")).toBeInTheDocument();
      expect(toggleButtonOption1).toBeInTheDocument();
      expect(toggleButtonOption2).toBeInTheDocument();
    });

    it("should update ToggleButtonGroup component", async () => {
      const input = "toggle";

      const { props } = await renderComponent({
        field: { input, label, options },
      });

      const toggleButtonOption1 = screen.getByRole("button", { name: options[0] });
      await userEvent.click(toggleButtonOption1);

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "toggle",
          value: options[0],
        },
      });
    });
  });

  describe("ToggleButtonGroup - boolean input type", () => {
    it("should render boolean ToggleButtonGroup component", async () => {
      const input = "boolean";

      await renderComponent({ field: { input, label } });
      expect(screen.getByTestId("FieldEditor-ToggleButtonGroup-boolean")).toBeInTheDocument();
    });

    it("should update boolean ToggleButtonGroup component", async () => {
      const input = "boolean";

      const { props } = await renderComponent({ field: { input, label } });
      const toggleOnButton = screen.getByRole("button", { name: /On/i });
      await userEvent.click(toggleOnButton);

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "boolean",
          value: true,
        },
      });
    });
  });

  describe("ColorPickerInput component", () => {
    it("renders a Color Picker input type rgb and triggers update action when value changes", async () => {
      const input = "rgb";

      const { props } = await renderComponent({
        field: { input, label },
      });

      const colorInput = screen.getByTestId("ColorPickerInput");
      fireEvent.click(colorInput);
      fireEvent.change(colorInput.querySelector("input")!, { target: { value: "255" } });

      expect(screen.getByTestId("ColorPickerInput")).toBeInTheDocument();
      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "rgb",
          value: "#225555",
        },
      });
    });

    it("renders a Color Picker input type rgba and triggers update action when value changes", async () => {
      const input = "rgba";

      const { props } = await renderComponent({
        field: { input, label },
      });

      const colorInput = screen.getByTestId("ColorPickerInput");
      fireEvent.click(colorInput);
      fireEvent.change(colorInput.querySelector("input")!, { target: { value: "255" } });

      expect(screen.getByTestId("ColorPickerInput")).toBeInTheDocument();
      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "rgba",
          value: "#225555ff",
        },
      });
    });
  });

  describe("Select input", () => {
    it("renders a select input and triggers update action when value changes", async () => {
      const option1 = BasicBuilder.string();
      const option2 = BasicBuilder.string();
      const options = [
        { label: option1, value: option1 },
        { label: option2, value: option2 },
      ];

      const input = "select";
      const { props } = await renderComponent({
        field: { input, label, options, value: "opt1" },
      });

      const select = screen.getByRole("combobox");
      fireEvent.mouseDown(select);
      const selectOption2 = await screen.findByText(option2);
      await userEvent.click(selectOption2);

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "select",
          value: option2,
        },
      });
    });
    it("filters a long list with its search field, and Enter picks the first match", async () => {
      const topics = [
        "/front/image",
        "/rear/image",
        "/left/image",
        "/right/image",
        "/front/depth",
        "/rear/depth",
        "/left/depth",
        "/right/depth",
      ];
      const options = topics.map((topic) => ({ label: topic, value: topic }));
      const { props } = await renderComponent({
        field: { input: "select", label, options, value: "/front/image" },
      });

      fireEvent.mouseDown(screen.getByRole("combobox"));
      const search = await screen.findByPlaceholderText("Search…");
      // A tap into the search selects nothing
      fireEvent.click(search);
      expect(props.actionHandler).not.toHaveBeenCalled();
      fireEvent.change(search, { target: { value: "rear dep" } });
      const shown = screen
        .getAllByRole("option")
        .filter((option) => option.style.display !== "none")
        .map((option) => option.textContent);
      expect(shown).toEqual(["/rear/depth"]);
      // The selected option stays the field's value while the search hides it
      expect(screen.getByRole("combobox", { hidden: true }).textContent).toBe("/front/image");

      fireEvent.keyDown(search, { key: "Enter" });
      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: { path: props.path, input: "select", value: "/rear/depth" },
      });
    });

    it("draws the colors of an option under its name, which stays the option's only text", async () => {
      const options = [
        { label: "Fire", value: "fire", colors: ["rgb(0, 0, 0)", "rgb(255, 0, 0)"] },
        { label: "Plain", value: "plain" },
      ];
      const { props } = await renderComponent({
        field: { input: "select", label, options, value: "fire" },
      });
      const select = screen.getByRole("combobox");
      expect(select.textContent).toBe("Fire");
      expect(within(select).getByTestId("FieldEditor-ColorBar")).toHaveAttribute("aria-hidden");

      fireEvent.mouseDown(select);
      const fire = await screen.findByRole("option", { name: "Fire" });
      expect(within(fire).getByTestId("FieldEditor-ColorBar").style.backgroundImage).toBe(
        "linear-gradient(to right, rgb(0, 0, 0), rgb(255, 0, 0))",
      );
      const plain = screen.getByRole("option", { name: "Plain" });
      expect(within(plain).queryByTestId("FieldEditor-ColorBar")).not.toBeInTheDocument();

      await userEvent.click(plain);
      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: { path: props.path, input: "select", value: "plain" },
      });
    });

    it("shows no search field for a short list", async () => {
      const options = [
        { label: "A", value: "a" },
        { label: "B", value: "b" },
      ];
      await renderComponent({ field: { input: "select", label, options, value: "a" } });
      fireEvent.mouseDown(screen.getByRole("combobox"));
      await screen.findByRole("listbox");
      expect(screen.queryByPlaceholderText("Search…")).toBeNull();
    });
  });

  describe("Vec3 input", () => {
    it("renders a vec3 input and triggers update action when value changes", async () => {
      const input = "vec3";
      const value = [1, 2, 3] as [number, number, number];
      const { props } = await renderComponent({
        field: { input, label, value },
      });
      // Above every starting value: a change to the value already shown fires no change event
      const newValue0 = BasicBuilder.number({ min: 10, max: 2000 });
      const newValue1 = BasicBuilder.number({ min: 10, max: 2000 });
      const newValue2 = BasicBuilder.number({ min: 10, max: 2000 });

      const vec3Input0 = screen.getByTestId("Vec3Input-0").querySelector("input")!;
      fireEvent.change(vec3Input0, { target: { value: newValue0 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "vec3",
          value: [newValue0, value[1], value[2]],
        },
      });

      const vec3Input1 = screen.getByTestId("Vec3Input-1").querySelector("input")!;
      fireEvent.change(vec3Input1, { target: { value: newValue1 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "vec3",
          value: [value[0], newValue1, value[2]],
        },
      });

      const vec3Input2 = screen.getByTestId("Vec3Input-2").querySelector("input")!;
      fireEvent.change(vec3Input2, { target: { value: newValue2 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "vec3",
          value: [value[0], value[1], newValue2],
        },
      });

      expect(props.actionHandler).toHaveBeenCalledTimes(3);
    });
  });

  describe("Vec2 input", () => {
    it("renders a vec2 input and triggers update action when value changes", async () => {
      const input = "vec2";
      const value = [1, 2] as [number, number];
      const { props } = await renderComponent({
        field: { input, label, value },
      });

      // Above every starting value: a change to the value already shown fires no change event
      const newValue0 = BasicBuilder.number({ min: 10, max: 2000 });
      const newValue1 = BasicBuilder.number({ min: 10, max: 2000 });

      const vec2Input0 = screen.getByTestId("Vec2Input-0").querySelector("input")!;
      fireEvent.change(vec2Input0, { target: { value: newValue0 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "vec2",
          value: [newValue0, value[1]],
        },
      });

      const vec2Input1 = screen.getByTestId("Vec2Input-1").querySelector("input")!;
      fireEvent.change(vec2Input1, { target: { value: newValue1 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "vec2",
          value: [value[0], newValue1],
        },
      });

      expect(props.actionHandler).toHaveBeenCalledTimes(2);
    });
  });

  describe("LegendControls input", () => {
    it("renders legend controls", async () => {
      const input = "legendcontrols";
      await renderComponent({
        field: { input, label },
      });

      expect(screen.getByTestId("LegendControls")).toBeInTheDocument();
    });
  });

  describe("Slider input", () => {
    it("renders a slider and triggers update action when value changes", async () => {
      const input = "slider";
      const value = 50;
      const min = 0;
      const max = 100;
      const step = 1;
      const { props } = await renderComponent({
        field: { input, label, value, min, max, step },
      });

      const slider = screen.getByRole("slider");
      fireEvent.change(slider, { target: { value: 75 } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: {
          path: props.path,
          input: "slider",
          value: 75,
        },
      });
    });
  });

  it("renders a message path input and triggers update action when value changes", async () => {
    const input = "messagepath";

    const { props } = await renderComponent({
      field: { input, label },
    });

    await waitFor(() => {
      expect(screen.getByRole("combobox")).toBeEnabled();
    });
    fireEvent.click(screen.getByTestId("autocomplete-textfield"));
    const inputField = screen.getByTestId("autocomplete-textfield").querySelector("input")!;
    const newValue = BasicBuilder.string();
    fireEvent.change(inputField, { target: { value: newValue } });

    expect(props.actionHandler).toHaveBeenCalledWith({
      action: "update",
      payload: {
        path: props.path,
        input: "messagepath",
        value: newValue,
      },
    });
  });

  it("shows the value while the point filter input loads, then triggers update actions", async () => {
    const { props } = await renderComponent({
      field: { input: "messagepath", label, value: "{z<2}", pointFields: ["z"] },
    });

    expect(screen.getByRole("combobox")).toHaveValue("{z<2}");
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toBeEnabled();
    });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "{z<3}" } });

    expect(props.actionHandler).toHaveBeenCalledWith({
      action: "update",
      payload: { path: props.path, input: "messagepath", value: "{z<3}" },
    });
  });

  describe("Foxglove settings fields", () => {
    it("renders a multiline-string input and dispatches its updates", async () => {
      const { props } = await renderComponent({
        field: { input: "multiline-string", label, value: "a" },
      });

      const textarea = screen
        .getByTestId("FieldEditor-MultilineTextField")
        .querySelector("textarea")!;
      fireEvent.change(textarea, { target: { value: "a\nb" } });

      expect(props.actionHandler).toHaveBeenCalledWith({
        action: "update",
        payload: { path: props.path, input: "multiline-string", value: "a\nb" },
      });
    });

    it("shows the caption under the field", async () => {
      const caption = BasicBuilder.string();
      await renderComponent({ field: { input: "string", label, caption } });

      expect(screen.getByTestId("FieldEditor-caption")).toHaveTextContent(caption);
    });

    it("shows a field's help and warning on a tap, where there is no hover", async () => {
      const warning = BasicBuilder.string();
      const help = BasicBuilder.string();
      await renderComponent({ field: { input: "string", label, help, warning } });
      // No native title tooltip on top of the help tooltip
      expect(screen.getByText(label)).not.toHaveAttribute("title");

      fireEvent.click(screen.getByRole("button", { name: label }));
      expect((await screen.findByRole("tooltip")).textContent).toBe(help);

      fireEvent.click(screen.getByRole("button", { name: warning }));
      expect(await screen.findByText(warning, { selector: "[role=tooltip] *" })).toBeTruthy();
    });

    it("shows a warning unless there is an error", async () => {
      const warning = BasicBuilder.string();
      const { rerender, props } = await renderComponent({
        field: { input: "string", label, warning },
      });
      expect(screen.getByTestId("FieldEditor-warning")).toBeInTheDocument();

      rerender(
        <FieldEditor
          actionHandler={props.actionHandler}
          path={props.path}
          field={{ input: "string", label, warning, error: BasicBuilder.string() }}
        />,
      );
      expect(screen.queryByTestId("FieldEditor-warning")).not.toBeInTheDocument();
    });
  });
});
