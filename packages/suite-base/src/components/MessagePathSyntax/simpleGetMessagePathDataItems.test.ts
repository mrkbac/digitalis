// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseMessagePath } from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite";

import { TopicArgIndex } from "./TopicArgIndex";
import { simpleGetMessagePathDataItems } from "./simpleGetMessagePathDataItems";

describe("simpleGetMessagePathDataItems", () => {
  it("returns root message if topic matches", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { foo: 42 },
    };
    expect(simpleGetMessagePathDataItems(message, parseMessagePath("/foo")!)).toEqual([
      { foo: 42 },
    ]);
    expect(simpleGetMessagePathDataItems(message, parseMessagePath("/bar")!)).toEqual([]);
  });

  it("evaluates expressions, one item per element of an array result", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { a: 5, b: 2, list: new Float32Array([1, 2]) },
    };
    const items = (path: string) => simpleGetMessagePathDataItems(message, parseMessagePath(path)!);
    expect(items("/foo.a - /foo.b")).toEqual([3]);
    expect(items("/foo.list * 2")).toEqual([2, 4]);
    expect(items("/foo.missing - 1")).toEqual([]);
    expect(items("/bar.a - 1")).toEqual([]);
  });

  it("reads no field of a string, alone or in an expression", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { name: "abc", items: [{ name: "a" }, { name: "ab" }] },
    };
    const items = (path: string) => simpleGetMessagePathDataItems(message, parseMessagePath(path)!);
    expect(items("/foo.name.length")).toEqual([]);
    expect(items("/foo.name.length * 1")).toEqual([]);
    expect(items("/foo.items[:].name.length * 1")).toEqual([]);
  });

  it("keeps the elements of operands lined up where one has no value", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: {
        items: [
          { v: [1], w: 10 },
          { v: [], w: 20 },
          { v: [3], w: 30 },
        ],
      },
    };
    const items = (path: string) => simpleGetMessagePathDataItems(message, parseMessagePath(path)!);
    expect(items("/foo.items[:].v[0]")).toEqual([1, 3]);
    expect(items("/foo.items[:].w - /foo.items[:].v[0]")).toEqual([9, 27]);
  });

  it("supports TypedArray messages", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: {
        bar: new Uint32Array([3, 4, 5]),
      },
    };
    expect(simpleGetMessagePathDataItems(message, parseMessagePath("/foo.bar")!)).toEqual([
      new Uint32Array([3, 4, 5]),
    ]);
    expect(simpleGetMessagePathDataItems(message, parseMessagePath("/foo.bar[0]")!)).toEqual([3]);
  });

  it.each([
    ["[-1]", [5]],
    ["[-3:]", [3, 4, 5]],
    ["[1:-2]", [2, 3, 4]],
    ["[-10:1]", [1, 2]],
    ["[9]", []],
  ])("resolves negative and out-of-range index %s", (slice, expected) => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { bar: [1, 2, 3, 4, 5] },
    };
    expect(simpleGetMessagePathDataItems(message, parseMessagePath(`/foo.bar${slice}`)!)).toEqual(
      expected,
    );
  });

  it("returns correct nested values", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: {
        foo: {
          bars: [
            { id: 1, name: "bar1" },
            { id: 1, name: "bar1-2" },
            { id: 2, name: "bar2" },
          ],
        },
      },
    };

    expect(
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[:]{id==1}")!),
    ).toEqual([
      { id: 1, name: "bar1" },
      { id: 1, name: "bar1-2" },
    ]);
    expect(
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[:]{id==1}.name")!),
    ).toEqual(["bar1", "bar1-2"]);
    expect(
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[:]{id==2}")!),
    ).toEqual([{ id: 2, name: "bar2" }]);
    expect(
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[:]{id==2}.name")!),
    ).toEqual(["bar2"]);
  });

  it("returns nothing for missing fields", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { foo: 1 },
    };
    expect(simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.baz.hello")!)).toEqual(
      [],
    );
  });

  it("throws for unsupported paths", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: {
        foo: {
          bars: [
            { id: 1, name: "bar1" },
            { id: 1, name: "bar1-2" },
            { id: 2, name: "bar2" },
          ],
        },
      },
    };

    expect(() =>
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[:]{id==$id}")!),
    ).toThrow("filterMatches only works on paths where global variables have been filled in");
    expect(() =>
      simpleGetMessagePathDataItems(message, parseMessagePath("/foo.foo.bars[$id]")!),
    ).toThrow("Variables in slices are not supported");
  });

  it("applies chained modifiers, field arguments and filters on modifier results", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 0, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: {
        image: { width: 4, height: 3 },
        orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
        vectors: [
          { x: 3, y: 4 },
          { x: 30, y: 40 },
        ],
        samples: new Float64Array([-1, 2, -3]),
      },
    };
    const get = (path: string) => simpleGetMessagePathDataItems(message, parseMessagePath(path)!);

    expect(get("/foo.image.@product(width, height).@mul(0.5)")).toEqual([6]);
    expect(get("/foo.orientation.@rpy.yaw.@degrees.@round")).toEqual([90]);
    expect(get("/foo.vectors[:].@norm{<=10}")).toEqual([5]);
    expect(get("/foo.samples.@abs.@max")).toEqual([3]);
    expect(get("/foo.samples[:].@abs")).toEqual([1, 2, 3]);
    // Modifiers that do not apply drop the item
    expect(get("/foo.image.@abs")).toEqual([]);
  });

  it("compares the stamp with the receive time for .@delay", () => {
    const message: MessageEvent = {
      topic: "/foo",
      receiveTime: { sec: 12, nsec: 500_000_000 },
      message: { header: { stamp: { sec: 12, nsec: 250_000_000 } } },
      schemaName: "",
      sizeInBytes: 0,
    };
    const get = (path: string) => simpleGetMessagePathDataItems(message, parseMessagePath(path)!);

    expect(get("/foo.@delay")).toEqual([0.25]);
    expect(get("/foo.header.stamp.@delay")).toEqual([0.25]);
    expect(get("/foo.@delay.@mul(1000)")).toEqual([250]);
    expect(get("/foo.@delay * 1000")).toEqual([250]);
    expect(get("(-/foo.@delay).@abs")).toEqual([0.25]);
    expect(get("/foo.header.@delay")).toEqual([]);

    // Moved by 100 s to line up with another recording; the stamp is not
    const shifted = {
      ...message,
      receiveTime: { sec: 112, nsec: 500_000_000 },
      recordedTime: message.receiveTime,
    };
    const path = parseMessagePath("/foo.@delay")!;
    expect(simpleGetMessagePathDataItems(shifted, path)).toEqual([0.25]);
  });

  it("drops items paired with a value older than the path's max_age", () => {
    const message = (topic: string, sec: number, x: number): MessageEvent => ({
      topic,
      receiveTime: { sec, nsec: 0 },
      sizeInBytes: 0,
      schemaName: "datatype",
      message: { x },
    });
    const path = parseMessagePath("(/a.x - /b.x).@max_age(2)")!;
    const topicArgs = TopicArgIndex.forPaths([path]);
    topicArgs.add([message("/b", 1, 10)]);

    expect(simpleGetMessagePathDataItems(message("/a", 3, 15), path, topicArgs)).toEqual([5]);
    expect(simpleGetMessagePathDataItems(message("/a", 4, 15), path, topicArgs)).toEqual([]);
  });
});
