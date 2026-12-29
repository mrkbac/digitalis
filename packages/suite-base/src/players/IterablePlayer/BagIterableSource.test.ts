// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { BagIterableSource } from "./BagIterableSource";

const latestTimes = (messages: readonly MessageEvent[]) =>
  Object.fromEntries(messages.map(({ topic, receiveTime }) => [topic, receiveTime]));

describe("BagIterableSource", () => {
  it.each(["example.bag", "example-bz2.bag", "demo-shuffled.bag"])(
    "finds each topic's latest message before a time in %s",
    async (name) => {
      const bytes = await readFile(join(import.meta.dirname, "../../test/fixtures", name));
      const source = new BagIterableSource({ type: "file", file: new File([bytes], name) });
      const { topics } = await source.initialize();
      const selection = new Map(topics.map((topic) => [topic.name, { topic: topic.name }]));
      const messages: MessageEvent<Uint8Array>[] = [];
      for await (const result of source.messageIterator({ topics: selection })) {
        if (result.type === "message-event") {
          messages.push(result.msgEvent);
        }
      }
      expect(messages.length).toBeGreaterThan(50);

      for (let i = 0; i < messages.length; i += Math.ceil(messages.length / 40)) {
        const time = messages[i]!.receiveTime;
        const before = messages.filter(({ receiveTime }) => compare(receiveTime, time) <= 0);

        const latest = await source.getBackfillMessages({ topics: selection, time });

        expect(latestTimes(latest)).toEqual(latestTimes(_.uniqBy(before.toReversed(), "topic")));
      }
    },
  );
});
