/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import { CAMERA_GRID_BUTTONS } from "@digitalis/suite-base/panels/CameraGrid/buttons";

import { panelMenuItems, usePanelMenuItems } from "./panelMenuItems";

describe("usePanelMenuItems", () => {
  it("keeps a comparison copy's actions apart from the primary's in one panel", () => {
    // A compared panel: one outer data-panel-id, one extension root per instance.
    const outer = document.createElement("div");
    outer.dataset.panelId = "Grid!a";
    const primary = document.createElement("div");
    primary.dataset.panelInstanceId = "Grid!a";
    const copy = document.createElement("div");
    copy.dataset.panelInstanceId = "Grid!a~copy";
    outer.append(primary, copy);

    const button = CAMERA_GRID_BUTTONS.downloadImage;
    const primaryItems = [{ button, onClick: () => {} }];
    const copyItems = [{ button, disabled: true, onClick: () => {} }];
    renderHook(() => {
      usePanelMenuItems(() => primaryItems, primary);
    });
    renderHook(() => {
      usePanelMenuItems(() => copyItems, copy);
    });

    expect(panelMenuItems("Grid!a")).toBe(primaryItems);
  });
});
