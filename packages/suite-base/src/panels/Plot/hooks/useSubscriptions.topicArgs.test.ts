/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";
import type { Mock } from "vitest";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import PlotBuilder from "@digitalis/suite-base/testing/builders/PlotBuilder";

import useSubscriptions from "./useSubscriptions";

vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: vi.fn(),
}));

vi.mock("@digitalis/suite-base/hooks/useGlobalVariables", () => ({
  __esModule: true,
  default: () => ({ globalVariables: {} }),
}));

describe("useSubscriptions with other topics' fields as modifier arguments", () => {
  it("subscribes to the fields of both topics", () => {
    const setSubscriptions = vi.fn();
    (useMessagePipeline as Mock).mockReturnValue(setSubscriptions);
    const config = PlotBuilder.config({
      xAxisVal: "timestamp",
      paths: [
        PlotBuilder.path({ value: "/a.data.@sub(/b.value)", timestampMethod: "receiveTime" }),
      ],
    });

    renderHook(() => {
      useSubscriptions(config, "id");
    });

    expect(setSubscriptions).toHaveBeenCalledWith("id", [
      { topic: "/a", preloadType: "full", fields: ["header", "data"] },
      { topic: "/b", preloadType: "full", fields: ["value"], pairsWith: ["/a"] },
    ]);
  });
});
