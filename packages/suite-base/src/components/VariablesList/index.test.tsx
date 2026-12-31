/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen, within } from "@testing-library/react";

import useGlobalVariables, {
  GlobalVariables,
} from "@digitalis/suite-base/hooks/useGlobalVariables";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { Toasts } from "@digitalis/suite-base/ui/Toasts";

import VariablesList from "./index";

function renderList(globalVariables: GlobalVariables = {}) {
  let current: GlobalVariables = {};
  function ReadVariables() {
    current = useGlobalVariables().globalVariables;
    return undefined;
  }
  render(
    <ThemeProvider isDark={false}>
      <MockCurrentLayoutProvider initialState={{ globalVariables }}>
        <VariablesList />
        <Toasts />
        <ReadVariables />
      </MockCurrentLayoutProvider>
    </ThemeProvider>,
  );
  return { variables: () => current };
}

function rename(from: string, to: string) {
  const input = screen.getByTestId(`global-variable-key-input-${from}`);
  const field = input.matches("input") ? input : input.querySelector("input")!;
  fireEvent.change(field, { target: { value: to } });
  fireEvent.blur(field);
}

function add(name: string, value: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "New variable" }), {
    target: { value: name },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Value of the new variable" }), {
    target: { value },
  });
  fireEvent.click(screen.getByTestId("add-variable-button"));
}

async function pickAction(name: string, action: string) {
  const row = screen
    .getAllByTestId("variable-row")
    .find((element) => within(element).queryByTestId(`global-variable-key-input-${name}`))!;
  fireEvent.click(within(row).getByTestId("variable-action-button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

describe("VariablesList", () => {
  it("adds variables with the type that was typed", () => {
    const { variables } = renderList();

    add("speed_limit", "25");
    add("$robot", "scout");
    add("is_on", "true");
    add("points", "[1, 2]");
    add("empty", "");

    expect(variables()).toEqual({
      speed_limit: 25,
      robot: "scout",
      is_on: true,
      points: [1, 2],
      empty: 0,
    });
  });

  it("does not add a variable whose name is taken or can't be used in a path", () => {
    const { variables } = renderList({ a: 1 });

    add("a", "2");
    add("two words", "2");

    expect(variables()).toEqual({ a: 1 });
  });

  it("edits each value in place", () => {
    const { variables } = renderList({ count: 1, is_on: false, robot: "a" });

    fireEvent.change(screen.getByRole("spinbutton", { name: "count" }), {
      target: { value: "2.75" },
    });
    fireEvent.click(screen.getByRole("button", { name: "On" }));
    const robot = screen.getByRole("textbox", { name: "robot" });
    fireEvent.change(robot, { target: { value: "25" } });
    fireEvent.blur(robot);

    // A text stays a text, whatever it looks like
    expect(variables()).toEqual({ count: 2.75, is_on: true, robot: "25" });
  });

  it("keeps a number while its field is empty", () => {
    const { variables } = renderList({ count: 1 });

    fireEvent.change(screen.getByRole("spinbutton", { name: "count" }), { target: { value: "" } });

    expect(variables()).toEqual({ count: 1 });
  });

  it("opens a list as JSON only when asked", () => {
    const { variables } = renderList({ points: [1, 2] });
    expect(screen.queryByTestId("global-variable-value-input")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "points" }));
    fireEvent.change(screen.getByTestId("global-variable-value-input"), {
      target: { value: "[3]" },
    });

    expect(variables()).toEqual({ points: [3] });
  });

  it("changes the type of a value through JSON", async () => {
    const { variables } = renderList({ a: 1 });

    await pickAction("a", "Edit as JSON");
    fireEvent.change(screen.getByTestId("global-variable-value-input"), {
      target: { value: "true" },
    });

    expect(variables()).toEqual({ a: true });
  });

  it("renames a variable at its place", () => {
    const { variables } = renderList({ a: 1, b: 2 });

    rename("a", "c");

    expect(Object.entries(variables())).toEqual([
      ["c", 1],
      ["b", 2],
    ]);
  });

  it("keeps the focus in the value when a rename ends by going there", () => {
    renderList({ a: 1 });
    const value = screen.getByRole("spinbutton", { name: "a" });
    fireEvent.change(screen.getByTestId("global-variable-key-input-a"), { target: { value: "c" } });
    fireEvent.blur(screen.getByTestId("global-variable-key-input-a"));

    expect(screen.getByRole("spinbutton", { name: "c" })).toBe(value);
  });

  it("follows a color that is changed as JSON", async () => {
    renderList({ color: "#ff0000" });

    await pickAction("color", "Edit as JSON");
    fireEvent.change(screen.getByTestId("global-variable-value-input"), {
      target: { value: '"#00ff00"' },
    });

    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "color" }).value).toBe("#00ff00");
  });

  it("shows and keeps every digit of a long number", () => {
    renderList({ time: 1234567.891 });

    expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: "time" }).value).toBe(
      "1234567.891",
    );
  });

  it("keeps the old name when the new one is taken", () => {
    const { variables } = renderList({ a: 1, b: 2 });

    rename("a", "b");

    expect(variables()).toEqual({ a: 1, b: 2 });
  });

  it("brings a deleted variable back to its place", async () => {
    const { variables } = renderList({ a: 1, b: 2 });

    await pickAction("a", "Delete variable");
    expect(variables()).toEqual({ b: 2 });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(Object.entries(variables())).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });
});
