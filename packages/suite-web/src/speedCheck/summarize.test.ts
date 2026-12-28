// SPDX-License-Identifier: MPL-2.0

import { summarizeFrames, summarizeProfile } from "./summarize";

describe("summarizeFrames", () => {
  it("summarizes the time between frames", () => {
    // 60 Hz for 9 frames, then one that took three refreshes
    const times = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12].map((n) => n * 16);
    expect(summarizeFrames(times)).toEqual({
      fps: 52.1,
      hz: 63,
      msMedian: 16,
      msP95: 48,
      msP99: 48,
      msMax: 48,
      over50ms: 0,
    });
  });

  it("fails without frames", () => {
    expect(() => summarizeFrames([5])).toThrow("No frames");
  });
});

describe("summarizeProfile", () => {
  it("splits own time from time in called functions", () => {
    const summary = summarizeProfile({
      resources: ["https://example.com/app.js"],
      frames: [{ name: "draw", resourceId: 0, line: 1, column: 20 }, { name: "sort" }],
      // draw > sort > draw, and draw alone
      stacks: [{ frameId: 0 }, { frameId: 1, parentId: 0 }, { frameId: 0, parentId: 1 }],
      samples: [
        { timestamp: 0 },
        { timestamp: 10, stackId: 0 },
        { timestamp: 20, stackId: 1 },
        { timestamp: 30, stackId: 2 },
      ],
    });
    expect(summary).toEqual({
      samples: 4,
      scriptShare: 0.75,
      self: [
        [50, "draw@app.js:1:20"],
        [25, "sort"],
      ],
      total: [
        [75, "draw@app.js:1:20"],
        [50, "sort"],
      ],
    });
  });
});
