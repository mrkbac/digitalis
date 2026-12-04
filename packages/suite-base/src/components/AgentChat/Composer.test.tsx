// SPDX-License-Identifier: MPL-2.0

import { recall } from "./Composer";
import { meterLevel } from "./ContextMeter";

describe("recall", () => {
  it("brings back the last question into an empty box", () => {
    expect(recall("", "What's in this recording?")).toBe("What's in this recording?");
  });

  it("leaves a box with text, or a chat without questions, as it is", () => {
    expect(recall("half a question", "What's in this recording?")).toBeUndefined();
    expect(recall("", undefined)).toBeUndefined();
  });
});

describe("meterLevel", () => {
  it("is muted below 70%, a warning to 90%, then an error", () => {
    expect(meterLevel(0.69)).toBe("normal");
    expect(meterLevel(0.7)).toBe("warning");
    expect(meterLevel(0.89)).toBe("warning");
    expect(meterLevel(0.9)).toBe("error");
  });
});
