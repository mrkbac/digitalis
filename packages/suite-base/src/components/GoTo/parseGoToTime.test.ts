// SPDX-License-Identifier: MPL-2.0

import { fromDate } from "@foxglove/rostime";

import { looksLikeTime, parseGoToTime } from "./parseGoToTime";

const at = (iso: string) => fromDate(new Date(iso));
// Ten minutes, over midnight in UTC
const range = {
  start: at("2026-03-04T23:55:00Z"),
  end: at("2026-03-05T00:05:00Z"),
  current: at("2026-03-05T00:00:00Z"),
};

describe("parseGoToTime", () => {
  it.each([
    ["1:30", at("2026-03-04T23:56:30Z")],
    ["90s", at("2026-03-04T23:56:30Z")],
    ["+5s", at("2026-03-05T00:00:05Z")],
    ["-1:00", at("2026-03-04T23:59:00Z")],
    ["+1h", range.end],
    ["2026-03-04 23:58:00", at("2026-03-04T23:58:00Z")],
    ["2026-03-04 11:58:00.250 PM UTC", at("2026-03-04T23:58:00.250Z")],
    ["2026-03-05T00:00:01.000000007Z", { sec: 1772668801, nsec: 7 }],
    ["1772668801.123456789", { sec: 1772668801, nsec: 123456789 }],
    ["1772668801123456789", { sec: 1772668801, nsec: 123456789 }],
    // A time of day on either day, where it can't be an offset
    ["23:56:10", at("2026-03-04T23:56:10Z")],
    ["0:20:00", at("2026-03-05T00:15:00Z")],
    ["/odom.x", undefined],
    ["2 * 4", undefined],
  ])("reads %s", (text, expected) => {
    expect(parseGoToTime(text, range, "UTC")).toEqual(expected);
  });

  it("reads a time of day in the shown time zone", () => {
    expect(parseGoToTime("15:56:10", range, "America/Los_Angeles")).toEqual(
      at("2026-03-04T23:56:10Z"),
    );
  });
});

describe("looksLikeTime", () => {
  it.each(["1", "1:3", "+5", "-500ms", "2026-03", "2026-03-04 11:58:00 PM UTC", "1772668801.5"])(
    "takes %s for a time",
    (text) => {
      expect(looksLikeTime(text)).toBe(true);
    },
  );
  it.each(["", "/odom", "2 * 4", "$speed > 2", "1 < /a.b", "odom"])("leaves %s", (text) => {
    expect(looksLikeTime(text)).toBe(false);
  });
});
