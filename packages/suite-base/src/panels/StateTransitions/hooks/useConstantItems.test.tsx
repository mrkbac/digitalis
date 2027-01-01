/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";

import { useConstantItems } from "./useConstantItems";

describe("useConstantItems", () => {
  it("gives a path without a topic one state from the start to the end", () => {
    const paths = ["/a.mode", 'concat("stand", "by")'].map((value) => ({
      value,
      timestampMethod: "receiveTime" as const,
    }));
    const startTime = { sec: 1, nsec: 0 };
    const endTime = { sec: 9, nsec: 0 };
    const { result } = renderHook(() => useConstantItems(paths), {
      wrapper: ({ children }) => (
        <MockCurrentLayoutProvider>
          <MockMessagePipelineProvider startTime={startTime} endTime={endTime}>
            {children}
          </MockMessagePipelineProvider>
        </MockCurrentLayoutProvider>
      ),
    });

    expect(Object.keys(result.current)).toEqual(['concat("stand", "by")']);
    const samples = result.current['concat("stand", "by")']!;
    expect(samples.size()).toBe(2);
    expect([samples.receiveTime(0), samples.receiveTime(1)]).toEqual([startTime, endTime]);
    expect(samples.sampleValue(1).value).toBe("standby");
  });
});
