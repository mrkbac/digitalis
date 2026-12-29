/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import useGlobalVariables, {
  GlobalVariables,
} from "@digitalis/suite-base/hooks/useGlobalVariables";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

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

describe("VariablesList", () => {
  it("adds a variable, names it and edits its value", () => {
    const { variables } = renderList();

    fireEvent.click(screen.getByTestId("add-variable-button"));
    rename("", "speed_limit");
    fireEvent.change(screen.getByDisplayValue('""'), { target: { value: "25" } });

    expect(variables()).toEqual({ speed_limit: 25 });
  });

  it("keeps the old name when the new one is taken", () => {
    const { variables } = renderList({ a: 1, b: 2 });

    rename("a", "b");

    expect(variables()).toEqual({ a: 1, b: 2 });
  });

  it("deletes a variable from its menu", async () => {
    const { variables } = renderList({ a: 1, b: 2 });

    fireEvent.click(screen.getAllByTestId("variable-action-button")[0]!);
    fireEvent.click(await screen.findByText("Delete variable"));

    expect(variables()).toEqual({ b: 2 });
  });
});
