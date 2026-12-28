// SPDX-License-Identifier: MPL-2.0

import { steadyReading } from "./steadyReading";

const RANGE = { min: -150, max: 150, decimals: 1 };

describe("steadyReading", () => {
  it.each([
    [-0.123, "00", "-0.1", "-"],
    [0.123, "00", "0.1", ""],
    [12.34, "0", "12.3", ""],
    [-149.96, "", "-150.0", "-"],
  ])("keeps the last digit of %s in place", (value, room, text, after) => {
    const reading = steadyReading(value, RANGE);
    // Only the width counts, and all digits are equally wide
    expect(reading.before.replaceAll(/\d/g, "0")).toBe(room);
    expect(reading).toMatchObject({ text, after });
  });

  it.each([0, -0, -0.04, 0.04])("shows no sign for %s, which rounds to zero", (value) => {
    expect(steadyReading(value, RANGE)).toMatchObject({ text: "0.0", after: "" });
  });

  it("balances digits beyond the range on the other side", () => {
    expect(steadyReading(1234.5, RANGE)).toMatchObject({
      before: "",
      text: "1,234.5",
      after: "1,",
    });
  });

  it("lets the limit itself stick out, so that the values below it are centered", () => {
    const percent = { min: 0, max: 100, decimals: 0, suffix: "%" };
    expect(steadyReading(54, percent)).toMatchObject({ before: "", text: "54%", after: "" });
    expect(steadyReading(100, percent)).toMatchObject({ before: "", text: "100%", after: "1" });
  });
});
