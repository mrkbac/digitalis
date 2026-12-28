// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseMessagePath } from "@digitalis/message-path";

import { pathToSubscribePayload } from "./subscription";

describe("subscription", () => {
  describe("pathToPayload", () => {
    const toPayload = (path: string) => {
      const parsed = parseMessagePath(path);
      if (parsed == undefined) {
        throw new Error(`invalid path: ${path}`);
      }

      return pathToSubscribePayload(parsed, "full");
    };

    it("ignores path without a property", () => {
      expect(toPayload("/foo")).toEqual(undefined);
      expect(toPayload("/foo.")).toEqual(undefined);
    });

    it("subscribes to the whole message when a modifier precedes the first field", () => {
      expect(toPayload("/foo.@product(width, height)")).toEqual({
        topic: "/foo",
        preloadType: "full",
      });
    });

    it("subscribes only to the stamp for .@delay", () => {
      const fields = ["header", "timestamp", "sec", "nsec", "nanosec"];
      expect(toPayload("/foo.@delay")).toEqual({ topic: "/foo", preloadType: "full", fields });
      expect(toPayload("/foo{mode==2}.@delay")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "mode", ...fields.slice(1)],
      });
      for (const path of ["/foo.@delay * 1000", "(/foo).@delay * 1000"]) {
        expect(toPayload(path)).toEqual({ topic: "/foo", preloadType: "full", fields });
      }
      expect(toPayload("(/foo).@product(a, b) * 2")).toEqual({
        topic: "/foo",
        preloadType: "full",
      });
    });

    it("subscribes to the fields an expression reads", () => {
      expect(toPayload("/foo.a.x - /foo{mode==2}.b + /bar.c")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "a", "mode", "b"],
      });
      expect(toPayload("/foo.@norm - 1")).toEqual({ topic: "/foo", preloadType: "full" });
    });

    it("subscribes to one field", () => {
      expect(toPayload("/foo.bar")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "bar"],
      });
    });

    it("subscribes to field and filter", () => {
      expect(toPayload("/foo{baz==2}.bar")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "baz", "bar"],
      });
    });

    it("subscribes to multiple filters", () => {
      expect(toPayload("/foo{baz==2}{fox==3}.bar")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "baz", "fox", "bar"],
      });
    });

    it("subscribes to every field a compound filter reads", () => {
      expect(toPayload("/foo{baz==2 or not (fox and mode!=null)}.bar")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "baz", "fox", "mode", "bar"],
      });
    });

    it("should ignore filters that come later", () => {
      expect(toPayload("/foo{fox==3}.bar{blah==2}")).toEqual({
        topic: "/foo",
        preloadType: "full",
        fields: ["header", "fox", "bar"],
      });
    });
  });
});
