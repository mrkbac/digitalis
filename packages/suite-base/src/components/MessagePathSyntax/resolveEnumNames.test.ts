// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { filterMatches, parseMessagePath } from "@digitalis/message-path";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { enumValuesByDatatypeAndField } from "@digitalis/suite-base/util/enums";

import { messagePathStructures } from "./messagePathsForDatatype";
import { enumNameProblem, resolveEnumNamesInPath } from "./resolveEnumNames";
import { simpleGetMessagePathDataItems } from "./simpleGetMessagePathDataItems";

const datatypes: RosDatatypes = new Map([
  [
    "robot",
    {
      definitions: [
        { name: "IDLE", type: "uint8", isConstant: true, value: 0 },
        { name: "MOVING", type: "uint8", isConstant: true, value: 2 },
        { name: "status", type: "uint8" },
        { name: "name", type: "string" },
        { name: "labels", type: "string", isArray: true },
        { name: "arms", type: "arm", isArray: true, isComplex: true },
      ],
    },
  ],
  [
    "arm",
    {
      definitions: [
        { name: "OPEN", type: "int32", isConstant: true, value: 5 },
        { name: "gripper", type: "int32" },
        { name: "HUGE", type: "float64", isConstant: true, value: 1e21 },
        { name: "scale", type: "float64" },
        { name: "id", type: "int32" },
        { name: "limit", type: "int32" },
      ],
    },
  ],
]);

function query(path: string, message: unknown): unknown[] {
  const resolved = resolveEnumNamesInPath(
    parseMessagePath(path)!,
    messagePathStructures(datatypes),
    enumValuesByDatatypeAndField(datatypes),
    "robot",
  );
  return simpleGetMessagePathDataItems(
    {
      topic: "/robot",
      schemaName: "robot",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      message,
    },
    resolved,
  );
}

describe("resolveEnumNamesInPath", () => {
  const message = {
    status: 2,
    name: "MOVING",
    arms: [
      { gripper: 5, id: 1, limit: 3 },
      { gripper: 0, id: 2, limit: 1 },
    ],
  };

  it("matches enum names like their values", () => {
    expect(query("/robot{status==MOVING}.status", message)).toEqual([2]);
    expect(query("/robot{status==2}.status", message)).toEqual([2]);
    expect(query("/robot{status!=IDLE}.status", message)).toEqual([2]);
    expect(query("/robot{status==IDLE}.status", message)).toEqual([]);
  });

  it("resolves enum names of nested and array element types", () => {
    expect(query("/robot.arms[:]{gripper==OPEN}.id", message)).toEqual([1]);
  });

  it("resolves enum names inside not, and, or", () => {
    expect(query("/robot.arms[:]{id==2 or gripper==OPEN}.id", message)).toEqual([1, 2]);
    expect(query("/robot.arms[:]{not gripper==OPEN}.id", message)).toEqual([2]);
  });

  it("compares large floats", () => {
    const arms = [
      { id: 1, scale: 1e21 },
      { id: 2, scale: 1 },
    ];
    expect(query("/robot.arms[:]{scale==HUGE}.id", { arms })).toEqual([1]);
  });

  it("compares with another field if the name is no constant", () => {
    expect(query("/robot.arms[:]{id<limit}.id", message)).toEqual([1]);
    expect(query("/robot.arms[:]{not id<limit}.id", message)).toEqual([2]);
  });

  it("resolves enum names next to expressions", () => {
    expect(query("/robot.arms[:]{id + 1<3}{gripper==OPEN}.id", message)).toEqual([1]);
    expect(query("/robot.arms[:]{gripper==OPEN and id<limit}.id", message)).toEqual([1]);
    expect(query("/robot.arms[:]{gripper!=OPEN and id>limit}.id", message)).toEqual([2]);
  });

  it("matches nothing for unknown names and never treats quoted strings as enums", () => {
    expect(query("/robot{status==STOPPED}.status", message)).toEqual([]);
    expect(query("/robot{name==MOVING}.status", message)).toEqual([]);
    expect(query('/robot{name=="MOVING"}.status', message)).toEqual([2]);
  });

  it("knows from the schema whether a function takes each value of an empty list", () => {
    const empty = { labels: [], arms: [] };
    expect(query("/robot.arms[:].length()", empty)).toEqual([0]);
    expect(query("/robot.labels[:].length()", empty)).toEqual([]);
    expect(query("/robot.labels[:].length() + 0", empty)).toEqual([]);
    expect(query("/robot.labels[:].lower().length()", empty)).toEqual([]);
    expect(query("/robot.labels[:].length().string().length()", empty)).toEqual([]);
    expect(query("/robot.labels[:].length().length()", empty)).toEqual([0]);
    expect(query("(/robot.arms[:]).length()", empty)).toEqual([0]);
    expect(query("length(/robot.arms[:]) + 1", empty)).toEqual([1]);
    expect(query("(/robot.labels[:]).length()", empty)).toEqual([]);
    expect(query("/robot{arms[:].length()==0}.arms.length()", empty)).toEqual([0]);
    expect(query("/robot{arms[:].length() + 0==0}.arms.length()", empty)).toEqual([0]);
    expect(query("/robot{labels[:].length()==0}.arms.length()", empty)).toEqual([]);
    expect(query("/robot.labels[:].@upper.length().@string", { labels: ["a", "bc"] })).toEqual([
      "1",
      "2",
    ]);
    expect(query('/robot.labels[:].string().contains("a")', empty)).toEqual([]);
    expect(query("/robot.labels[:].lower().length().max()", { labels: ["a", "bc"] })).toEqual([2]);
    expect(query("/robot.labels[:].length()", { labels: ["a", "bc"] })).toEqual([1, 2]);
  });

  it("matches nothing when the enum name was never resolved", () => {
    const filter = parseMessagePath("/robot{status==MOVING}")!.messagePath[0]!;
    expect(filter.type === "filter" && filterMatches(filter, { status: 2 })).toBe(false);
  });
});

describe("enumNameProblem", () => {
  it("does not call a constant unknown that may share its value with another", () => {
    const shared: RosDatatypes = new Map([
      [
        "robot",
        {
          definitions: [
            { name: "OK", type: "uint8", isConstant: true, value: 0 },
            { name: "READY", type: "uint8", isConstant: true, value: 0 },
            { name: "FAULT", type: "uint8", isConstant: true, value: 1 },
            { name: "status", type: "uint8" },
          ],
        },
      ],
    ]);
    const problem = (path: string) =>
      enumNameProblem(
        parseMessagePath(path)!.messagePath,
        messagePathStructures(shared).robot!,
        enumValuesByDatatypeAndField(shared),
      );
    expect(problem("/robot{status==FAULT}")).toBeUndefined();
    expect(problem("/robot{status==FAULTT}")?.fix).toBeUndefined();
    expect(problem("/robot{status==OK}")).toEqual({
      message: "OK is unknown or shares its value with another constant. Use the number",
      loc: { start: 15, end: 17 },
    });
  });
});
