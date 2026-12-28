// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { BasicBuilder } from "@lichtblick/test-builders";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import LayoutBuilder from "@digitalis/suite-base/testing/builders/LayoutBuilder";

import { isLayoutEqual } from "./isLayoutEqual";

describe("isLayoutEqual", () => {
  describe("when comparing identical layouts", () => {
    it("should return true for exact same layout objects", () => {
      // Given
      const layout = LayoutBuilder.data();

      // When
      const result = isLayoutEqual(layout, layout);

      // Then
      expect(result).toBe(true);
    });

    it("should return true for layouts with identical content", () => {
      // Given
      const layoutBaseline = LayoutBuilder.data();
      const layoutCurrent = layoutBaseline;

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(true);
    });
  });

  describe("when comparing layouts with differences", () => {
    it("should return false when panel configuration changes", () => {
      // Given
      const panelId = BasicBuilder.string();
      const layoutBaseline = LayoutBuilder.data({
        configById: {
          [panelId]: { id: "panel1", type: "3DPanel" },
        },
      });
      const layoutCurrent = LayoutBuilder.data({
        configById: {
          [panelId]: { id: "panel1", type: "MapPanel" },
        },
      });

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(false);
    });

    it("should return false when a config key present in baseline is absent in current layout", () => {
      // Given
      const panelId = BasicBuilder.string();
      const layoutBaseline = LayoutBuilder.data({
        configById: {
          [panelId]: { topic: BasicBuilder.string() },
        },
      });
      const layoutCurrent = LayoutBuilder.data({
        configById: {
          [panelId]: {},
        },
      });

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(false);
    });

    it("should return false when baseline top-level field differs", () => {
      const speedA = BasicBuilder.number();
      const speedB = speedA + BasicBuilder.number();
      // Given
      const layoutBaseline = LayoutBuilder.data({ globalVariables: { speed: speedA } });
      const layoutCurrent = LayoutBuilder.data({ globalVariables: { speed: speedB } });

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(false);
    });
  });

  describe("when current layout has config keys not present in baseline", () => {
    const base = LayoutBuilder.data({ configById: { "Table!a": { title: "x" } } });
    const withConfigs = (configById: LayoutData["configById"]) => ({
      ...base,
      configById: { ...base.configById, ...configById },
    });

    it.each([
      { panel: "Table!a", description: "a panel" },
      { panel: "Table!new", description: "a panel without a config yet" },
    ])("ignores what $description filled in, but not the user's own value", ({ panel }) => {
      const filled = { [panel]: { topicPath: "" } };
      const current = (topicPath: string) =>
        withConfigs({ [panel]: { ...base.configById[panel], topicPath } });

      expect(isLayoutEqual(base, current(""), filled)).toBe(true);
      expect(isLayoutEqual(base, current("/odom"), filled)).toBe(false);
      expect(isLayoutEqual(base, current("/odom"))).toBe(false);
    });

    it("ignores a saved value that a panel changed or removed itself", () => {
      const current = withConfigs({ "Table!a": { title: undefined } });
      expect(isLayoutEqual(base, current)).toBe(false);
      expect(isLayoutEqual(base, current, { "Table!a": { title: undefined } })).toBe(true);
      expect(isLayoutEqual(base, current, { "Table!a": { title: "y" } })).toBe(false);
    });

    it("ignores new undefined values", () => {
      const current = withConfigs({ "Table!a": { title: "x", topicPath: undefined } });
      expect(isLayoutEqual(base, current)).toBe(true);
    });
  });

  describe("when current layout has additional undefined fields", () => {
    it("should return true when current layout has extra undefined fields", () => {
      // Given
      const layoutBaseline = LayoutBuilder.data();
      const layoutCurrent = {
        ...layoutBaseline,
        extraField: undefined,
      } as LayoutData & { extraField: undefined };

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(true);
    });

    it("should return false when current layout has extra defined fields", () => {
      // Given
      const layoutBaseline = LayoutBuilder.data();
      const layoutCurrent = {
        ...layoutBaseline,
        extraField: BasicBuilder.string(),
      } as LayoutData & { extraField: string };

      // When
      const result = isLayoutEqual(layoutBaseline, layoutCurrent);

      // Then
      expect(result).toBe(false);
    });
  });
});
