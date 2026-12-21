/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { AppSettingsTab } from "./types";
import { useActiveTab } from "./useActiveTab";

type Request = { initialTab: AppSettingsTab | undefined; open: boolean };

describe("useActiveTab", () => {
  it("starts on the requested tab, or General", () => {
    const requested = renderHook(() => useActiveTab({ initialTab: "about", open: true }));
    const unspecified = renderHook(() => useActiveTab({ initialTab: undefined, open: true }));

    expect(requested.result.current[0]).toBe("about");
    expect(unspecified.result.current[0]).toBe("general");
  });

  it("switches to the tab of a new request while open", () => {
    const initialProps: { request: Request } = { request: { initialTab: undefined, open: true } };
    const { result, rerender } = renderHook(({ request }) => useActiveTab(request), {
      initialProps,
    });

    rerender({ request: { initialTab: "changelog", open: true } });

    expect(result.current[0]).toBe("changelog");
  });

  it("returns to the requested tab after the user picked another one", () => {
    const initialProps: { request: Request } = { request: { initialTab: "changelog", open: true } };
    const { result, rerender } = renderHook(({ request }) => useActiveTab(request), {
      initialProps,
    });
    act(() => {
      result.current[1]("general");
    });

    rerender({ request: { initialTab: "changelog", open: true } });

    expect(result.current[0]).toBe("changelog");
  });

  it("keeps the user's tab while the request is unchanged", () => {
    const request: Request = { initialTab: "changelog", open: true };
    const { result, rerender } = renderHook(() => useActiveTab(request));
    act(() => {
      result.current[1]("general");
    });

    rerender();

    expect(result.current[0]).toBe("general");
  });
});
