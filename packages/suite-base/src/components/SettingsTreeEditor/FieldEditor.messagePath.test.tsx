/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { render, waitFor } from "@testing-library/react";

import { FieldEditor } from "@digitalis/suite-base/components/SettingsTreeEditor/FieldEditor";
import { EditorSettingsTreeField } from "@digitalis/suite-base/components/SettingsTreeEditor/types";

const messagePathInput = vi.hoisted(() => vi.fn((_props: Record<string, unknown>) => null));
vi.mock("@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput", () => ({
  default: messagePathInput,
}));

// How message path field flags from both extension APIs reach the input.
describe("FieldEditor messagepath flags", () => {
  const renderField = async (field: Partial<EditorSettingsTreeField>) => {
    render(
      <FieldEditor
        actionHandler={vi.fn()}
        path={["root", "path"]}
        field={{ input: "messagepath", label: "Path", ...field } as EditorSettingsTreeField}
      />,
    );
    await waitFor(() => {
      expect(messagePathInput).toHaveBeenCalled(); // it loads when first needed
    });
    return messagePathInput.mock.lastCall?.[0];
  };

  beforeEach(() => {
    messagePathInput.mockClear();
  });

  it.each([
    [{ supportsMathModifiers: true }, true],
    [{ supportsMessagePathFunctions: true }, true],
    [{ supportsMathModifiers: false, supportsMessagePathFunctions: true }, false],
    [{}, undefined],
  ])("maps %o to supportsMathModifiers=%s", async (flags, expected) => {
    expect((await renderField(flags))?.supportsMathModifiers).toBe(expected);
  });

  it.each([
    [{ supportsTimeSeriesMessagePathFunctions: true }, true],
    [{ supportsTimeSeriesMessagePathFunctions: false }, false],
    [{}, undefined],
  ])("maps %o to supportsStreamModifiers=%s", async (flags, expected) => {
    expect((await renderField(flags))?.supportsStreamModifiers).toBe(expected);
  });

  it("passes validTopics, validTypes and supportsNumbers through", async () => {
    const flags = { validTopics: ["/a"], validTypes: ["float64"], supportsNumbers: true };
    expect(await renderField(flags)).toEqual(expect.objectContaining(flags));
  });
});
