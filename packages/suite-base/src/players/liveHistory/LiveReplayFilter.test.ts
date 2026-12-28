// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite-base/players/types";

import { LiveReplayFilter } from "./LiveReplayFilter";

const at = (sec: number, id: string, topic = "/a"): MessageEvent => ({
  topic,
  schemaName: "State",
  receiveTime: { sec, nsec: 0 },
  sizeInBytes: 0,
  message: { id },
});
const ids = (events: readonly unknown[]) =>
  (events as MessageEvent[]).map((event) => (event.message as { id: string }).id);

describe("LiveReplayFilter", () => {
  it("drops replays, also of several messages with the same time", () => {
    const filter = new LiveReplayFilter();
    filter.takeNew([at(1, "a"), at(2, "b"), at(2, "c")]);

    expect(filter.seek({ sec: 2, nsec: 0 })).toBe(true);

    expect(ids(filter.takeNew([at(1, "a"), at(2, "b"), at(2, "c"), at(2, "d")]))).toEqual(["d"]);
    expect(ids(filter.takeNew([at(3, "e")]))).toEqual(["e"]);
  });

  it("lets topics through that it has not seen before the seek", () => {
    const filter = new LiveReplayFilter();
    filter.takeNew([at(5, "a")]);
    filter.seek({ sec: 5, nsec: 0 });

    expect(ids(filter.takeNew([at(1, "b", "/b"), at(1, "c")]))).toEqual(["b"]);
  });

  it("starts over when the source's clock went back", () => {
    const filter = new LiveReplayFilter();
    filter.takeNew([at(5, "a")]);

    expect(filter.seek({ sec: 1, nsec: 0 })).toBe(false);

    expect(ids(filter.takeNew([at(1, "b")]))).toEqual(["b"]);
  });
});
