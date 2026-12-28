/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";
import { createElement } from "react";

import {
  ContributeCommandsContext,
  contributedCommands,
  useContributeCommands,
} from "./contributedCommands";

describe("useContributeCommands", () => {
  it("offers a mounted component's current actions, apart for each panel", () => {
    const run = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ title }) => {
        useContributeCommands(() => [{ id: "app", title, run }]);
        useContributeCommands(() => [{ id: "panel", title, run }], { panelId: "Map!a" });
      },
      { initialProps: { title: "before" } },
    );
    rerender({ title: "after" });

    expect(contributedCommands()).toEqual([{ id: "app", title: "after", run }]);
    expect(contributedCommands("Map!a")).toEqual([{ id: "panel", title: "after", run }]);
    expect(contributedCommands("Map!b")).toEqual([]);

    unmount();
    expect(contributedCommands()).toEqual([]);
    expect(contributedCommands("Map!a")).toEqual([]);
  });

  it("offers nothing from a workspace of its own", () => {
    renderHook(
      () => {
        useContributeCommands(() => [{ id: "demo", title: "Demo", run: vi.fn() }]);
      },
      {
        wrapper: ({ children }) =>
          createElement(ContributeCommandsContext.Provider, { value: false }, children),
      },
    );
    expect(contributedCommands()).toEqual([]);
  });
});
