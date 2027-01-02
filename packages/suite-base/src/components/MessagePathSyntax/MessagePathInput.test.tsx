/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { BasicBuilder } from "@lichtblick/test-builders";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { useDebounce } from "use-debounce";
import type { Mock } from "vitest";

import { MessagePath, parseMessagePath } from "@digitalis/message-path";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import MockPanelContextProvider from "@digitalis/suite-base/components/MockPanelContextProvider";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import MockLayoutManager from "@digitalis/suite-base/services/LayoutManager/MockLayoutManager";

import MessagePathInput, {
  getFirstInvalidVariableFromRosPath,
  getModifierNameAutocomplete,
  getModifierResultFieldAutocomplete,
} from "./MessagePathInput";
import { messagePathStructures } from "./messagePathsForDatatype";
import { MessagePathInputBaseProps } from "./types";

// Re-assignable mocks for tests
let mockDatatypes = new Map();
let mockCloudFields: { topic: string; schemaName: string; names: string[] } | undefined;
let mockTopics: Array<{ name: string; schemaName?: string }> = [];

vi.mock("@digitalis/suite-base/hooks/useGlobalVariables");
vi.mock("@digitalis/suite-base/components/MessagePipeline");
vi.mock("@digitalis/suite-base/context/CurrentLayoutContext");
vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useDataSourceInfo: () => ({
    datatypes: mockDatatypes,
    topics: mockTopics,
  }),
  useMessageReducer: () => mockCloudFields,
}));
vi.mock("@digitalis/suite-base/services/LayoutManager/LayoutManager", () => ({
  default: vi.fn(() => {
    return new MockLayoutManager();
  }),
}));
vi.mock("use-debounce");

describe("getFirstInvalidVariableFromRosPath", () => {
  it("returns all possible message paths when not passing in `validTypes`", () => {
    const defaultOperator = "==";
    const rosPath: MessagePath = {
      topicName: "/some_topic",
      topicNameRepr: "/some_topic",
      messagePath: [
        { type: "name", name: "fieldName", repr: "fieldName" },
        { type: "slice", start: 0, end: Infinity },
        {
          type: "filter",
          path: ["myId"],
          value: { variableName: "not_yet_set_global_var", startLoc: 10 },
          nameLoc: 11,
          valueLoc: 10,
          repr: "myId==$not_yet_set_global_var",
          operator: defaultOperator,
        },
      ],
      modifier: undefined,
    };
    expect(getFirstInvalidVariableFromRosPath(rosPath, {})).toEqual({
      loc: 10,
      variableName: "not_yet_set_global_var",
    });

    expect(getFirstInvalidVariableFromRosPath(rosPath, { not_yet_set_global_var: 5 })).toEqual(
      undefined,
    );
  });
});

describe("modifier autocomplete", () => {
  const structure = messagePathStructures(
    new Map([
      [
        "msg",
        {
          definitions: [
            { name: "speed", type: "float64" },
            { name: "speeds", type: "float64", isArray: true },
            { name: "orientation", type: "quaternion" },
            { name: "position", type: "point" },
          ],
        },
      ],
      [
        "quaternion",
        {
          definitions: ["x", "y", "z", "w"].map((name) => ({ name, type: "float64" })),
        },
      ],
      ["point", { definitions: ["x", "y", "z"].map((name) => ({ name, type: "float64" })) }],
    ]),
  ).msg;

  const nameAutocomplete = (
    path: string,
    {
      supportsStreamModifiers = false,
      frames,
    }: { supportsStreamModifiers?: boolean; frames?: string[] } = {},
  ) => {
    return getModifierNameAutocomplete(path, structure, { supportsStreamModifiers, frames });
  };

  it("offers the known frames for a position", () => {
    expect(
      nameAutocomplete("/t.position.@i", { frames: ["map", "odom"] })?.autocompleteItems,
    ).toEqual(["norm()", 'in("map")', 'in("odom")']);
    // Without a frame in the message
    expect(nameAutocomplete("/t.position.@i")?.autocompleteItems).toEqual(["norm()"]);
    expect(nameAutocomplete("/t.speed.@i", { frames: ["map"] })?.autocompleteItems).not.toContain(
      'in("map")',
    );
  });

  it("suggests modifier names that apply to the value", () => {
    expect(nameAutocomplete("/t.orientation.@r")).toEqual({
      autocompleteItems: ["norm()", "rpy()", "ypr()", "yrp()"],
      autocompleteFilterText: "r",
      autocompleteRange: { start: 15, end: 17 },
    });
    // Without the old `@`, too
    expect(nameAutocomplete("/t.speed.ab")).toMatchObject({
      autocompleteItems: expect.arrayContaining(["abs()"]),
      autocompleteFilterText: "ab",
      autocompleteRange: { start: 9, end: 11 },
    });
    // A message has fields as well, which are offered with its functions
    expect(nameAutocomplete("/t.orientation.r")).toBeUndefined();
    expect(nameAutocomplete("/t.speed.@")?.autocompleteItems).toContain("mul(1)");
    expect(nameAutocomplete("/t.speed.@")?.autocompleteItems).not.toContain("delta()");
    expect(
      nameAutocomplete("/t.speed.@", { supportsStreamModifiers: true })?.autocompleteItems,
    ).toContain("delta()");
    // Only scalar modifiers follow a time-series modifier
    const afterDelta = nameAutocomplete("/t.speed.@delta.@ab", { supportsStreamModifiers: true });
    expect(afterDelta?.autocompleteItems).toContain("abs()");
    expect(afterDelta?.autocompleteItems).not.toContain("length()");
    expect(afterDelta?.autocompleteItems).not.toContain("delta()");
    // Except for one more after unwrap
    const afterUnwrap = nameAutocomplete("/t.speed.@unwrap.@de", { supportsStreamModifiers: true });
    expect(afterUnwrap?.autocompleteItems).toContain("derivative()");
    expect(afterUnwrap?.autocompleteItems).not.toContain("unwrap()");
    expect(afterDelta?.autocompleteFilterText).toBe("ab");
    expect(nameAutocomplete("/t.speed.delta().ab")).toEqual({
      ...afterDelta,
      autocompleteItems: expect.arrayContaining(["abs()"]),
      autocompleteRange: { start: 17, end: 19 },
    });
  });

  it("suggests functions of all values of a slice", () => {
    const suggested = nameAutocomplete("/t.speeds[:].m")?.autocompleteItems;
    expect(suggested).toEqual(expect.arrayContaining(["max(0)", "max()", "mean()", "length()"]));
    expect(suggested).not.toContain("diff()");
    expect(nameAutocomplete("/t.speeds[0].m")?.autocompleteItems).not.toContain("mean()");
    expect(nameAutocomplete("/t.speeds[:].max().m")?.autocompleteItems).not.toContain("mean()");
  });

  it("suggests fields of a modifier result", () => {
    const path = "/t.orientation.@rpy.y";
    expect(
      getModifierResultFieldAutocomplete(path, parseMessagePath(path)!, structure, {}),
    ).toEqual({
      autocompleteItems: expect.arrayContaining([
        ".orientation.@rpy.roll",
        ".orientation.@rpy.pitch",
        ".orientation.@rpy.yaw",
      ]),
      autocompleteFilterText: ".orientation.@rpy.y",
      autocompleteRange: { start: 2, end: Infinity },
    });
    const numeric = "/t.speed.@abs.";
    expect(
      getModifierResultFieldAutocomplete(numeric, parseMessagePath(numeric)!, structure, {}),
    ).toBeUndefined();
  });
});

describe("MessagePathInput Component", () => {
  const mockOnChange = vi.fn();
  (useGlobalVariables as Mock).mockReturnValue({
    globalVariables: {},
    setGlobalVariables: vi.fn(),
  });
  (useMessagePipeline as Mock).mockReturnValue({});
  (useDebounce as Mock).mockImplementation((value) => {
    return [value];
  });

  const renderComponent = (propsOverride: Partial<MessagePathInputBaseProps> = {}) => {
    const props: MessagePathInputBaseProps = {
      onChange: mockOnChange,
      path: "",
      index: 0,
      ...propsOverride,
    };

    const ui: React.ReactElement = (
      <MockPanelContextProvider>
        <MessagePathInput {...props} />
      </MockPanelContextProvider>
    );

    return {
      ...render(ui),
      user: userEvent.setup(),
    };
  };

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("should update value when onChange is called", async () => {
    renderComponent();

    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "newValue" } });

    expect(input.getAttribute("value")).toBe("newValue");
  });

  it('should insert "}" after typing "{"', async () => {
    const { user } = renderComponent();

    const input = screen.getByRole("combobox");
    await user.type(input, "{{");

    expect(mockOnChange).toHaveBeenCalledWith("{}", 0);
  });

  it.each([0, 20])(
    'keeps the cursor inside the inserted "}" when the value arrives %d ms late',
    async (delay) => {
      function Harness() {
        const [path, setPath] = React.useState("/t.x");
        const onChange = (value: string) => {
          if (delay === 0) {
            setPath(value);
          } else {
            setTimeout(() => {
              setPath(value);
            }, delay);
          }
        };
        return (
          <MockPanelContextProvider>
            <MessagePathInput path={path} onChange={onChange} />
          </MockPanelContextProvider>
        );
      }
      render(<Harness />);
      const input = screen.getByRole<HTMLInputElement>("combobox");

      await userEvent.type(input, "{{");

      await waitFor(() => {
        expect(input.value).toBe("/t.x{}");
        expect(input.selectionStart).toBe(5);
      });
    },
  );

  it.each([
    ["/t.x{id==1}", 10, true],
    ["/t.x{id==1", 10, false],
    ["/t{a==1.x{}", 7, false],
  ])('typing "}" in %s at %d moves past an inserted one: %s', (path, cursor, isTypedOver) => {
    renderComponent({ path });
    const input = screen.getByRole<HTMLInputElement>("combobox");
    input.setSelectionRange(cursor, cursor);

    // What React makes `onBeforeInput` from in jsdom; false if it was prevented
    const isInserted = fireEvent.keyPress(input, { key: "}", charCode: 125, which: 125 });

    expect(isInserted).toBe(!isTypedOver);
    expect(input.selectionStart).toBe(isTypedOver ? cursor + 1 : cursor);
  });

  it.each<[string, Partial<MessagePathInputBaseProps>, boolean]>([
    ["/t.x.@abs", {}, true],
    ["/t.x.@abs", { supportsMathModifiers: true }, false],
    ["/t.x.@delta", { supportsMathModifiers: true }, true],
    ["/t.x.@delta", { supportsMathModifiers: true, supportsStreamModifiers: true }, false],
    ["/t.x.@@delta", { supportsMathModifiers: true, supportsStreamModifiers: true }, true],
    [
      "/t.x.@derivative.@abs.@degrees",
      { supportsMathModifiers: true, supportsStreamModifiers: true },
      false,
    ],
    [
      "/t.x.@derivative.@length",
      { supportsMathModifiers: true, supportsStreamModifiers: true },
      true,
    ],
    ["/t.x.@delta.@integral", { supportsMathModifiers: true, supportsStreamModifiers: true }, true],
    ["/t.x - /t.x * 2", {}, true],
    ["/t.x - /t.x * 2", { supportsMathModifiers: true }, false],
    ["/t.x - /u.x", { supportsMathModifiers: true }, false],
    ["/t.x - /u.y", { supportsMathModifiers: true }, true],
    ["/t.x - /nope.x", { supportsMathModifiers: true }, false],
    ["/nope.y - /t.y", { supportsMathModifiers: true }, true],
    ["/t.x - /t", { supportsMathModifiers: true }, true],
    ["/t.x >= 2", { supportsMathModifiers: true }, false],
    ["/t.x >= 2", { supportsMathModifiers: true, validTypes: ["float64"] }, true],
    ["/nope.x >= 2", { supportsMathModifiers: true, validTypes: ["float64"] }, true],
    ["/t.x *2", { supportsMathModifiers: true }, true],
    ["(/t.x - /u.x).@delta", { supportsMathModifiers: true }, true],
    ["(/t.x - /u.x).@delta", { supportsMathModifiers: true, supportsStreamModifiers: true }, false],
    ["(/t.x)", {}, false],
    ["(/t.x - /t.x).@abs", { supportsMathModifiers: true }, false],
    ["(/t.x - /t.x).@ab", { supportsMathModifiers: true }, true],
    ["/t.x + (/t.x + 1).@mul($nope)", { supportsMathModifiers: true }, true],
  ])("flags %s as invalid with %p: %p", (path, props, invalid) => {
    mockTopics = [
      { name: "/t", schemaName: "msg" },
      { name: "/u", schemaName: "msg" },
    ];
    mockDatatypes = new Map([["msg", { definitions: [{ name: "x", type: "float64" }] }]]);

    renderComponent({ path, ...props });

    expect(screen.getByRole("combobox").getAttribute("aria-invalid")).toBe(String(invalid));
  });

  describe("why a path is marked", () => {
    const DIAGNOSTIC = '/robot/io/status.status[:]{name=="io_node"}.values[:]{key=="LIMIT/valid"}';
    const PLOT_TYPES = ["float64", "string", "message"];
    const datatypes = new Map([
      ["diag", { definitions: [{ name: "status", type: "status", isArray: true }] }],
      [
        "status",
        {
          definitions: [
            { name: "name", type: "string" },
            { name: "values", type: "keyValue", isArray: true },
            { name: "source", type: "source" },
          ],
        },
      ],
      ["source", { definitions: [{ name: "id", type: "string" }] }],
      [
        "keyValue",
        {
          definitions: [
            { name: "key", type: "string" },
            { name: "value", type: "string" },
          ],
        },
      ],
    ]);
    const topic = { name: "/robot/io/status", schemaName: "diag" };
    const marked = (propsOverride: Partial<MessagePathInputBaseProps>) => {
      renderComponent({ validTypes: PLOT_TYPES, ...propsOverride });
      const field = screen.getByTestId("autocomplete-textfield");
      return {
        state:
          screen.getByRole("combobox").getAttribute("aria-invalid") === "true"
            ? "error"
            : field.className.includes("inputWarning")
              ? "warning"
              : undefined,
        reason: field.getAttribute("title") ?? undefined,
      };
    };

    beforeEach(() => {
      mockTopics = [topic];
      mockDatatypes = datatypes;
    });

    it("accepts a string field behind slices and filters", () => {
      expect(marked({ path: `${DIAGNOSTIC}.value` })).toEqual({});
    });

    it("colors a path and marks only its wrong part", () => {
      const { unmount } = renderComponent({ path: `${DIAGNOSTIC}.value` });
      const overlay = () => screen.getByRole("combobox").nextElementSibling;
      const topicParts = [...overlay()!.querySelectorAll("span[style]")];
      expect(overlay()!.textContent).toBe(`${DIAGNOSTIC}.value`);
      expect(topicParts.map((el) => el.textContent)).toEqual(["robot", "io", "status"]);
      unmount();

      renderComponent({ path: `${DIAGNOSTIC}.vale` });
      expect(overlay()!.textContent).toBe(`${DIAGNOSTIC}.vale`);
      expect(overlay()!.querySelectorAll("span[style]")).toHaveLength(3);
      expect(screen.getByTestId("path-problem").textContent).toBe("vale");
      expect(screen.getByTestId("autocomplete-textfield").className).not.toContain("inputError");
    });

    it("draws a broken path in the error color while disabled", () => {
      renderComponent({ path: `${DIAGNOSTIC}.vale`, disabled: true });
      expect(screen.queryByTestId("path-problem")).toBeNull();
      expect(screen.getByTestId("autocomplete-textfield").className).toContain("inputError");
    });

    // «» are around the part that must be marked
    it.each([
      ["/robot/io/status.«nope»", {}],
      ["/robot/io/status.«nope».name", {}],
      ["/robot/io/status.status[:].«nme»", {}],
      ["/robot/io/status.status.«name»", {}],
      ["/robot/io/status.status[0].name«[0]»", {}],
      ['/robot/io/status.status[:]{«nme»=="a"}.name', {}],
      ['/robot/io/status.status[:]{name=="nme" and «nme»=="a"}.name', {}],
      ['/robot/io/status.status[:]{source.«nope»=="a"}.name', {}],
      ['/robot/io/status.status[:]{source.«nope».id=="a"}.name', {}],
      ['/robot/io/status.status[:]{source.id.«nope»=="a"}.name', {}],
      ['/robot/io/status.status[:]{source.id=="a" and source.«nope»=="b"}.name', {}],
      ['1 + /robot/io/status.status[:]{source.«nope»=="a"}.name', { supportsMathModifiers: true }],
      ["/robot/io/status.status[:]«{}».name", {}],
      ["/robot/io/status.«status»", {}],
      ["«/robot/io/status»", { validTypes: ["string"] }],
      ["/robot/io/status«.»", {}],
      ["/robot/io/status.status[«$i»].name", {}],
      ["/robot/io/status.status[:]{name==«$i»}.name", {}],
      ["/robot/io/status.status«.@length»", {}],
      ["/robot/io/status.status[0].name«.@delta»", {}],
      ["/robot/io/status.status«.@nope(2)»", { supportsMathModifiers: true }],
      ["/robot/io/status.status[:«:»]", {}],
      ["/robot/io/status.status[0].name«==»1", { supportsMathModifiers: true }],
      ["  (/robot/io/status.«nope»)", {}],
      ["1 + (/robot/io/status.«nope» + 2)", { supportsMathModifiers: true }],
      [
        "/robot/io/status.status.@length + /robot/io/status.status[0].«nope»",
        { supportsMathModifiers: true },
      ],
      [
        "(/robot/io/status.status.@length + 1)«.@nope»",
        { supportsMathModifiers: true, validTypes: ["float64"] },
      ],
      ["«/robot/io/status.status[0].name == 'a'»", {}],
      ["/missing.x«.@nope»", { supportsMathModifiers: true }],
      ["/missing.x«.@nope» + 1", { supportsMathModifiers: true }],
      ["/missing.x«{key - 1}».y", {}],
      ["((/missing.x + 1).@sum + 1)«.@max»", { supportsMathModifiers: true }],
    ] as [string, Partial<MessagePathInputBaseProps>][])("marks %s", (expected, props) => {
      const [before, problem, after] = expected.split(/[«»]/);
      marked({ path: `${before}${problem}${after}`, ...props });
      const mark = screen.getByTestId("path-problem");
      expect(mark.textContent).toBe(problem);
      const range = document.createRange();
      range.selectNodeContents(mark.parentElement!);
      range.setEndBefore(mark);
      expect(range.toString()).toBe(before);
    });

    it("warns when the topic is not in the data", () => {
      mockTopics = [{ name: "/other", schemaName: "diag" }];
      expect(marked({ path: `${DIAGNOSTIC}.value` })).toEqual({
        state: "warning",
        reason: "Topic /robot/io/status is not in the current data",
      });
    });

    it.each([
      ["/missing.x.@ab", "error", ".@ab is unknown"],
      ["/noschema.x.@ab", "error", ".@ab is unknown"],
      ["/noschema.x.@abs", undefined, undefined],
      ["/noschema.x", undefined, undefined],
      ["/missing.x{key - 1}.@abs", "error", "The filter {key - 1} is not finished"],
      ["/missing.x{key - 1}.y + 1", "error", "The filter {key - 1} is not finished"],
      ["/noschema.x{}.y", "error", "The filter {} is not finished"],
    ])("checks what it can in %s without a schema", (path, state, reason) => {
      mockTopics = [topic, { name: "/noschema", schemaName: undefined }];
      expect(marked({ path, supportsMathModifiers: true, validTypes: ["float64"] })).toEqual({
        state,
        reason,
      });
    });

    it("warns when the schema is not loaded", () => {
      mockDatatypes = new Map();
      expect(marked({ path: `${DIAGNOSTIC}.value` })).toEqual({
        state: "warning",
        reason: "The schema diag is not loaded, so the fields can't be checked",
      });
    });

    it("does not mark valid syntax before a data source has topics", () => {
      mockTopics = [];
      mockDatatypes = new Map();
      expect(marked({ path: `${DIAGNOSTIC}.value` })).toEqual({});
    });

    it("does not mark an expression before a data source has topics, without autocomplete", () => {
      mockTopics = [];
      expect(
        marked({ path: "/a.x - /b.x", supportsMathModifiers: true, disableAutocomplete: true }),
      ).toEqual({});
    });

    it.each(["42", "-1.5", "1e3", " .5 "])("accepts the number %s where supported", (path) => {
      expect(marked({ path, supportsNumbers: true })).toEqual({});
    });

    it.each([
      ["/robot/io/status.status[", '"[" is not closed'],
      [`${DIAGNOSTIC}.vale`, "No such field: .vale. Did you mean .value?"],
      ["/robot/io/status.stat[:].name", "No such field: .stat"],
      ["/robot/io/status.status.name", "Pick an element before .name, like [0] or [:]"],
      ["/robot/io/status.status[0].name[0]", "Only arrays can be indexed with [ ]"],
      [
        '/robot/io/status.status[:]{nme=="a"}.name',
        'The filter {nme=="a"} does not fit this field. Did you mean name?',
      ],
      ["/robot/io/status.status", "A value of type array can't be used here"],
      ["/robot/io/status.status[$i].name", "Unknown variable $i"],
      ["/robot/io/status.status.@length", "Functions like .abs() are not supported here"],
      [
        "/robot/io/status.status[0].name.@delta",
        "Time-series functions like .delta() are not supported here",
      ],
    ])("explains the error in %s", (path, reason) => {
      expect(marked({ path })).toEqual({ state: "error", reason });
    });
  });

  describe("corrections", () => {
    const MATH = { supportsMathModifiers: true, supportsStreamModifiers: true };

    beforeEach(() => {
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
      (useGlobalVariables as Mock).mockReturnValue({ globalVariables: { threshold: 1 } });
      mockTopics = [
        { name: "/odom", schemaName: "odom" },
        { name: "/state", schemaName: "odom" },
      ];
      mockDatatypes = new Map([
        [
          "odom",
          {
            definitions: [
              { name: "velocity", type: "float64" },
              { name: "frame", type: "string" },
              { name: "items", type: "item", isArray: true },
              { name: "rotation", type: "quaternion" },
              { name: "a b", type: "item" },
            ],
          },
        ],
        [
          "quaternion",
          { definitions: ["x", "y", "z", "w"].map((name) => ({ name, type: "float64" })) },
        ],
        [
          "item",
          {
            definitions: [
              { name: "MOVING", type: "uint8", isConstant: true, value: 1 },
              { name: "PARKED", type: "uint8", isConstant: true, value: 2 },
              { name: "mode", type: "uint8" },
              { name: "label", type: "string" },
              { name: "size", type: "float64" },
            ],
          },
        ],
      ]);
    });

    const openList = (path: string, onChange = vi.fn()) => {
      const { user } = renderComponent({ path, onChange, ...MATH });
      const input = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.focus(input);
      return {
        user,
        input,
        onChange,
        title: screen.getByTestId("autocomplete-textfield").getAttribute("title"),
        first: screen.queryAllByRole("option")[0]?.textContent,
        options: screen.queryAllByRole("option").map((option) => option.textContent),
      };
    };

    // «» are around what is wrong, and what it becomes
    it.each([
      ["/odom.«velocty»", "«velocity»", "Did you mean .velocity?"],
      ["/odom.velocity - /state.«velocty»", "«velocity»", "Did you mean .velocity?"],
      ["/odom.«velocty» - /state.velocity", "«velocity»", "Did you mean .velocity?"],
      ["/odom.velocity«.@derivitive»", "«.derivative()»", "Did you mean .derivative()?"],
      ["(/odom.velocity - 1)«.@derivitive»", "«.derivative()»", "Did you mean .derivative()?"],
      ["/odom.velocity«.@rond(2)» + 1", "«.round(2)»", "Did you mean .round(2)?"],
      ["/odom.velocity.@delta«.@rond(2)»", "«.round(2)»", "Did you mean .round(2)?"],
      ["«/odmo».velocity", "«/odom»", "Did you mean /odom?"],
      ["/odom.velocity - «/satte».velocity", "«/state»", "Did you mean /state?"],
      ["/odom.items[:]{«lable»=='a'}.size", "«label»", "Did you mean label?"],
      ["/odom.items[:]{mode==«MOVNG»}.size", "«MOVING»", "Did you mean MOVING?"],
      ["/odom.items[:]{mode==«MOVNG»}.size * 2", "«MOVING»", "Did you mean MOVING?"],
      ["/odom.items[:]{label==«box»}.size", '«"box"»', 'Did you mean "box"?'],
      ["/odom.velocity * «$treshold»", "«$threshold»", "Did you mean $threshold?"],
      ["«-/odom».velocity", "«- /odom»", "Add spaces around the operator"],
      ["/odom.velocity > 1 «&&» 2 > 1", "«and»", "Did you mean and?"],
      ["/odom.velocity«-2»", "« - 2»", "Add spaces around the operator"],
      ["/odom.velocity«*»3.6", "« * »", "Add spaces around the operator"],
      ["/odom.«Velocity»", "«velocity»", "Did you mean .velocity?"],
      ["/odom.velocity.@add(/state.«velocty»)", "«velocity»", "Did you mean .velocity?"],
      [
        "/odom.velocity.@max(/odom.velocity, /state.«velocty»)",
        "«velocity»",
        "Did you mean .velocity?",
      ],
      ["(/odom.velocity - 1).@add(/state.«velocty»)", "«velocity»", "Did you mean .velocity?"],
      ["/odom.velocity.@add(/state.«velocty») * 2", "«velocity»", "Did you mean .velocity?"],
      ["/odom.velocity.@delta.@add(/state.«velocty»)", "«velocity»", "Did you mean .velocity?"],
      ["«/Odom»", "«/odom»", "Did you mean /odom?"],
    ])("corrects only the wrong part of %s", async (marked, fixed, label) => {
      const path = marked.replaceAll(/[«»]/g, "");
      const expected = marked.replace(/«.*»/, () => fixed.slice(1, -1));

      const { user, first, onChange } = openList(path);

      expect(first).toBe(label);
      await user.click(screen.getAllByRole("option")[0]!);
      expect(onChange.mock.lastCall![0]).toBe(expected);
    });

    it("applies a certain correction with Enter and stays in the input", async () => {
      const { user, input, title, onChange } = openList("/odom.velocty");
      expect(title).toBe("No such field: .velocty. Did you mean .velocity?");
      expect(input.getAttribute("aria-description")).toBe(title);

      await user.type(input, "{Enter}");

      expect(onChange.mock.lastCall![0]).toBe("/odom.velocity");
      expect(document.activeElement).toBe(input);
    });

    it("does not change a topic that may still come with Enter", async () => {
      const { user, input, first, onChange } = openList("/odmo.velocity");
      expect(first).toBe("Did you mean /odom?");

      await user.type(input, "{Enter}");
      expect(onChange).not.toHaveBeenCalled();
      await user.type(input, "{ArrowDown}{Enter}");
      expect(onChange.mock.lastCall![0]).toBe("/odom.velocity");
    });

    it.each([
      "/odom.speed",
      "--/odom.velocity",
      "/odom.velocity.@nope",
      "/other.velocity",
      "/odom.items[0].x",
    ])("does not guess for %s", (path) => {
      const { title } = openList(path);
      expect(title).not.toBeNull();
      expect(title).not.toContain("Did you mean");
    });

    it("leaves a name that is still being typed to the list", () => {
      expect(openList("/odom.velocit").first).toBe(".velocity");
    });

    it("does not offer a certain correction again as an item", () => {
      const { options } = openList("/odom.velocty");
      expect(options[0]).toBe("Did you mean .velocity?");
      expect(options).not.toContain(".velocity");
    });

    it("keeps the item of a topic, which continues with its fields", async () => {
      const onChange = vi.fn();
      const { user } = renderComponent({
        path: "odom",
        onChange,
        validTypes: ["float64"],
        ...MATH,
      });
      fireEvent.focus(screen.getByRole("combobox"));
      const options = screen.getAllByRole("option");
      expect(options[0]!.textContent).toBe("/odom");
      await user.click(options[0]!);
      expect(onChange.mock.lastCall![0]).toBe("/odom.");
    });

    it("only suggests topics that are valid here", () => {
      renderComponent({ path: "/odmo.velocity", validTopics: ["/state"], ...MATH });
      expect(screen.getByTestId("autocomplete-textfield").getAttribute("title")).toBe(
        "Topic /odmo is not in the current data",
      );
    });

    it.each([
      ["/odom.velocity.@add(/state.velocity)", null],
      ["/odom.velocity.@add(/state.speed)", "No such field: /state.speed"],
      ["/odom.velocity.@add(/state.velocity-1)", "No such field: /state.velocity-1"],
      ["/odom.velocity.@add(/state.velocity.x)", "No such field: /state.velocity.x"],
      ["/odom.velocity.@add(/other.speed)", null], // can't be checked
    ])("checks the field in %s", (path, expected) => {
      expect(openList(path).title).toBe(expected);
    });

    it.each([
      ["/odom.items[:]{size-1>0}.size", "Put spaces around operators, like /a.x - /a.y"],
      ["/odom.items[:]{size - 1>nope}.size", "No such field: nope"],
      [
        "/odom.items[:]{size - 1>/state.velocity}.size",
        "/state: a filter can only read the fields of what it filters",
      ],
      ["/odom.items[:]{size - 1}.size", "The filter {size - 1} is not finished"],
      ["/odom.items[:]{(size - 1).@length>1}.size", ".@length is unknown or does not fit a number"],
    ])("explains what is wrong with the arithmetic in %s", (path, expected) => {
      expect(openList(path).title).toBe(expected);
    });

    it("accepts arithmetic in a filter", () => {
      expect(openList("/odom.items[:]{size - 1<size * 2}.size").title).toBeFalsy();
    });

    it("puts the cursor after the corrected part", async () => {
      function Harness() {
        const [path, setPath] = React.useState("/odom.velocty - /state.velocity");
        return (
          <MockPanelContextProvider>
            <MessagePathInput path={path} onChange={setPath} {...MATH} />
          </MockPanelContextProvider>
        );
      }
      render(<Harness />);
      const input = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.focus(input);
      fireEvent.click(screen.getAllByRole("option")[0]!);

      expect(input.value).toBe("/odom.velocity - /state.velocity");
      await waitFor(() => {
        expect(input.selectionStart).toBe("/odom.velocity".length);
      });
      expect(input.selectionEnd).toBe("/odom.velocity".length);
    });

    it("only offers corrections that end in a path that parses", () => {
      const valid = [
        "/odom.velocity - /state.velocity",
        "/odom.items[:]{size>0 and label=='a'}.size.@round(2)",
        "(/odom.velocity * $threshold).@abs",
      ];
      const mistakes = valid.flatMap((path) =>
        [...path.matchAll(/\w{4,}/g)].flatMap(({ 0: word, index }) =>
          [
            word.slice(0, 2) + word.slice(3),
            word[0]! + word[2]! + word[1]! + word.slice(3),
            word.toUpperCase(),
            `${word}-1`,
            `${word}-`,
          ].map((wrong) => path.slice(0, index) + wrong + path.slice(index + word.length)),
        ),
      );
      let fixed = 0;
      const broken: string[] = [];
      for (const mistake of mistakes) {
        let path = mistake;
        let steps = 0;
        for (; steps < 10; steps++) {
          const onChange = vi.fn();
          const { unmount } = renderComponent({ path, onChange, ...MATH });
          fireEvent.focus(screen.getByRole("combobox"));
          const first = screen.queryAllByRole("option")[0];
          const isCorrection = /^(Did you mean|Add spaces)/.test(first?.textContent ?? "");
          if (isCorrection) {
            fireEvent.click(first!);
            path = onChange.mock.lastCall![0];
          }
          unmount();
          if (!isCorrection) {
            break;
          }
        }
        if (steps > 0) {
          fixed++;
          if (parseMessagePath(path) == undefined) {
            broken.push(`${mistake} became ${path}`);
          }
        }
      }
      expect(broken).toEqual([]);
      expect(fixed).toBeGreaterThan(20);
    });

    it("suggests what a closed call gives", () => {
      openList("rpy(/odom.rotation).");
      const options = screen.getAllByRole("option").map(({ textContent }) => textContent);
      expect(options.slice(0, 3).map((text) => /^\w+/.exec(text)?.[0])).toEqual([
        "roll",
        "pitch",
        "yaw",
      ]);
      expect(options.some((text) => text.startsWith("abs"))).toBe(false);
    });

    it("replaces only the function after a name in backticks", () => {
      const { onChange } = openList("/odom{`a b`.size.ab<1}.velocity");
      fireEvent.click(screen.getAllByRole("option")[0]!);
      expect(onChange.mock.lastCall![0]).toBe("/odom{`a b`.size.abs()<1}.velocity");
    });

    it("suggests functions after a group and selects their argument", async () => {
      const onChange = vi.fn();
      function Harness() {
        const [path, setPath] = React.useState("(/odom.velocity - 1).@mu");
        return (
          <MockPanelContextProvider>
            <MessagePathInput
              path={path}
              onChange={(value) => {
                setPath(value);
                onChange(value);
              }}
              {...MATH}
            />
          </MockPanelContextProvider>
        );
      }
      render(<Harness />);
      const input = screen.getByRole<HTMLInputElement>("combobox");
      fireEvent.focus(input);

      const [option] = screen.getAllByRole("option");
      expect(option!.textContent).toMatch(/^mul\(1\)/);
      fireEvent.click(option!);

      expect(onChange).toHaveBeenLastCalledWith("(/odom.velocity - 1).mul(1)");
      await waitFor(() => {
        expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe("1");
      });
    });
  });

  describe("autoComplete logic", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      // jsdom has no layout: give the virtualized list's scroll container a height
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
      (useGlobalVariables as Mock).mockReturnValue({
        globalVariables: {},
        setGlobalVariables: vi.fn(),
      });
    });

    it("should resolve to 'topicName' when path is empty (rosPath is null)", async () => {
      // Given
      const topic1 = { name: `/${BasicBuilder.string()}`, schemaName: "std_msgs/String" };
      const topic2 = { name: `/${BasicBuilder.number()}`, schemaName: "std_msgs/Int32" };
      mockTopics = [topic1, topic2];
      mockDatatypes = new Map();

      // When
      renderComponent({ path: "" });
      const input = screen.getByRole("combobox");
      fireEvent.click(input);
      fireEvent.focus(input);

      // Then
      // Wait for autocomplete options to appear
      const options = await screen.findAllByRole("option");
      expect(options).toHaveLength(2);
      expect(options[0]!.textContent).toBe(topic1.name);
      expect(options[1]!.textContent).toBe(topic2.name);
    });

    it("only suggests topics listed in validTopics", async () => {
      mockTopics = [
        { name: "/a", schemaName: "std_msgs/String" },
        { name: "/b", schemaName: "std_msgs/String" },
      ];
      mockDatatypes = new Map();

      renderComponent({ path: "", validTopics: ["/b"] });
      const input = screen.getByRole("combobox");
      fireEvent.click(input);
      fireEvent.focus(input);

      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual(["/b"]);
    });

    it("lists topics of the prioritized schema first", async () => {
      mockTopics = [
        { name: "/a", schemaName: "pkg/A" },
        { name: "/b", schemaName: "pkg/B" },
      ];
      mockDatatypes = new Map();

      renderComponent({ path: "", prioritizedDatatype: "pkg/B" });
      const input = screen.getByRole("combobox");
      fireEvent.click(input);
      fireEvent.focus(input);

      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual(["/b", "/a"]);
    });

    it.each(["/a.items[$]", "/a.items[$:]", "/a.items[:$]", "/a.items[:]{id==$}"])(
      "suggests the layout's variables in %s",
      async (path) => {
        (useGlobalVariables as Mock).mockReturnValue({ globalVariables: { row: 1, col: 2 } });
        mockTopics = [{ name: "/a", schemaName: "pkg/A" }];
        mockDatatypes = new Map([
          ["pkg/A", { definitions: [{ name: "items", type: "pkg/Item", isArray: true }] }],
          ["pkg/Item", { definitions: [{ name: "id", type: "int32" }] }],
        ]);

        try {
          renderComponent({ path });
          const input = screen.getByRole("combobox");
          fireEvent.click(input);
          fireEvent.focus(input);

          const options = await screen.findAllByRole("option");
          expect(options.map((option) => option.textContent)).toEqual(["$row", "$col"]);
        } finally {
          (useGlobalVariables as Mock).mockReturnValue({ globalVariables: {} });
        }
      },
    );

    it("colors topic segments in topic suggestions but not in field suggestions", async () => {
      // Given
      mockTopics = [{ name: "/camera/front", schemaName: "custom/Type" }];
      mockDatatypes = new Map([
        [
          "custom/Type",
          { definitions: [{ name: "value", type: "float64", isArray: false, isComplex: false }] },
        ],
      ]);
      const colored = (option: HTMLElement) =>
        [...option.querySelectorAll<HTMLElement>("span[style]")].map((el) => el.textContent);

      // When
      const { unmount } = renderComponent({ path: "" });
      fireEvent.focus(screen.getByRole("combobox"));
      const [topicOption] = await screen.findAllByRole("option");

      // Then
      expect(topicOption!.textContent).toBe("/camera/front");
      expect(colored(topicOption!)).toEqual(["camera", "front"]);

      // When
      unmount();
      renderComponent({ path: "/camera/front.", validTypes: ["primitive"] });
      fireEvent.focus(screen.getByRole("combobox"));
      const [fieldOption] = await screen.findAllByRole("option");

      // Then
      expect(fieldOption!.textContent).toBe(".value");
      expect(colored(fieldOption!)).toEqual([]);
    });

    it("completes the operand at the end of an expression", async () => {
      mockTopics = [{ name: "/t", schemaName: "msg" }];
      mockDatatypes = new Map([
        [
          "msg",
          {
            definitions: [
              { name: "speed", type: "float64" },
              { name: "limit", type: "float64" },
            ],
          },
        ],
      ]);
      const onChange = vi.fn();

      renderComponent({ path: "/t.speed - /t.li", supportsMathModifiers: true, onChange });
      const input = screen.getByRole("combobox");
      expect(input.closest("[title]")?.getAttribute("title")).toBe("No such field: /t.li");
      fireEvent.click(input);
      fireEvent.focus(input);

      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual([".limit"]);
      fireEvent.click(options[0]!);
      expect(onChange).toHaveBeenCalledWith("/t.speed - /t.limit");
    });

    it("shows what each function does", async () => {
      mockTopics = [{ name: "/t", schemaName: "msg" }];
      mockDatatypes = new Map([["msg", { definitions: [{ name: "speed", type: "float64" }] }]]);

      renderComponent({ path: "/t.speed.@rou", supportsMathModifiers: true });
      const input = screen.getByRole("combobox");
      fireEvent.click(input);
      fireEvent.focus(input);

      const [option] = await screen.findAllByRole("option");
      expect(option!.textContent).toMatch(/^round\(2\)Rounds to /);
    });

    describe("points of a cloud", () => {
      const options = async (path: string) => {
        renderComponent({ path, supportsMathModifiers: true });
        const input = screen.getByRole<HTMLInputElement>("combobox");
        fireEvent.click(input);
        fireEvent.focus(input);
        return (await screen.findAllByRole("option")).map((option) => option.textContent);
      };

      beforeEach(() => {
        mockTopics = [{ name: "/lidar", schemaName: "sensor_msgs/PointCloud2" }];
        mockDatatypes = new Map([
          [
            "sensor_msgs/PointCloud2",
            {
              definitions: [
                { name: "fields", type: "string", isArray: true },
                { name: "point_step", type: "uint32" },
                { name: "data", type: "uint8", isArray: true },
              ],
            },
          ],
        ]);
        mockCloudFields = {
          topic: "/lidar",
          schemaName: "sensor_msgs/PointCloud2",
          names: ["x", "z", "intensity"],
        };
      });
      afterEach(() => {
        mockCloudFields = undefined;
      });

      it("suggests the fields that the cloud has", async () => {
        expect(await options("/lidar.points[:].")).toEqual([
          ".points[:].intensity",
          ".points[:].x",
          ".points[:].z",
        ]);
      });

      it("suggests functions in a filter", async () => {
        expect(await options("/lidar.points[:]{x.@ab}")).toEqual([
          expect.stringMatching(/^abs\(\)Distance from zero/),
        ]);
      });

      it("replaces a whole function, also with spaces in it", async () => {
        const onChange = vi.fn();
        const path = "/lidar.points[:]{x.@mu(   1)<2}";
        renderComponent({ path, onChange, supportsMathModifiers: true });
        const input = screen.getByRole<HTMLInputElement>("combobox");
        fireEvent.click(input);
        fireEvent.focus(input);
        fireEvent.click((await screen.findAllByRole("option"))[0]!);
        expect(onChange.mock.lastCall?.[0]).toMatch(/^\/lidar\.points\[:\]\{x\.mul\(\d+\)<2\}$/);
      });

      it.each(["(/lidar.points[:]{z>1}).@length", "(/lidar.points[:]{z>1}).@length + 1"])(
        "accepts the count %s",
        (path) => {
          renderComponent({ path, supportsMathModifiers: true });
          expect(screen.getByRole("combobox").closest("[title]")).toBeNull();
        },
      );

      it("does not apply the fields of one cloud to another", () => {
        mockTopics = [...mockTopics, { name: "/radar", schemaName: "sensor_msgs/PointCloud2" }];
        renderComponent({
          path: "/lidar.points[0].z - /radar.points[0].ring",
          supportsMathModifiers: true,
        });
        expect(screen.getByRole("combobox").closest("[title]")).toBeNull();
      });

      it("marks a field that the cloud does not have", () => {
        renderComponent({ path: "/lidar.points[:].intensty" });
        const title = screen.getByRole("combobox").closest("[title]")?.getAttribute("title");
        expect(title).toMatch(/^No such field/);
      });

      it("accepts any field until a message came", () => {
        mockCloudFields = undefined;
        renderComponent({ path: "/lidar.points[:]{ring>3}.intensty" });
        expect(screen.getByRole("combobox").closest("[title]")).toBeNull();
      });
    });

    it("should resolve to 'topicName' when typing partial topic name", async () => {
      const topic1 = { name: `/camera/${BasicBuilder.string()}`, schemaName: "std_msgs/String" };
      const topic2 = { name: `/camera/${BasicBuilder.string()}`, schemaName: "std_msgs/String" };
      mockTopics = [topic1, topic2];
      mockDatatypes = new Map();

      renderComponent({ path: "/cam" });
      const input = screen.getByRole("combobox");

      fireEvent.click(input);
      fireEvent.focus(input);

      // Wait for options to appear, then verify them by text content
      const options = await screen.findAllByRole("option");
      expect(options).toHaveLength(2);
      expect(options[0]!.textContent).toBe(topic1.name);
      expect(options[1]!.textContent).toBe(topic2.name);
    });

    it("should show field options after selecting a topic from autocomplete", async () => {
      // Given
      mockTopics = [{ name: `/topic1`, schemaName: "custom/Type" }];
      mockDatatypes = new Map([
        [
          "custom/Type",
          {
            definitions: [
              { name: "value1", type: "float64", isArray: false, isComplex: false },
              { name: "value2", type: "string", isArray: false, isComplex: false },
            ],
          },
        ],
      ]);

      renderComponent({ path: "/topic1.", validTypes: ["primitive"] });
      const input = screen.getByRole("combobox");
      // When/Then
      fireEvent.click(input);
      fireEvent.focus(input);
      // Then
      const options = await screen.findAllByRole("option");
      expect(options).toHaveLength(2);
      expect(options[0]!.textContent).toBe(".value1");
      expect(options[1]!.textContent).toBe(".value2");
    });
  });
});
