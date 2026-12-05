// SPDX-License-Identifier: MPL-2.0

import { MessagePipelineContext } from "@lichtblick/suite-base/components/MessagePipeline";

import { clipReport, configPaths, tallyMessages } from "./clipReport";

const event = (topic: string, message: unknown) =>
  ({ topic, schemaName: "S", receiveTime: { sec: 0, nsec: 0 }, message, sizeInBytes: 0 }) as const;
const tick = (messages: unknown[]) =>
  ({ playerState: { activeData: { messages } } }) as unknown as MessagePipelineContext;

describe("tallyMessages", () => {
  it("counts each tick's messages on the topics once, keeping the last, until stopped", () => {
    let listener: ((state: MessagePipelineContext) => void) | undefined;
    const unsubscribe = vi.fn();
    const { tallies, stop } = tallyMessages(
      (fn) => {
        listener = fn;
        return unsubscribe;
      },
      new Set(["/speed"]),
    );
    const first = tick([event("/speed", { v: 1 }), event("/other", {})]);
    listener!(first);
    // The same tick again: the pipeline's state changes for more than new messages.
    listener!(first);
    listener!(tick([event("/speed", { v: 2 })]));
    expect(tallies.get("/speed")).toMatchObject({ count: 2, last: { message: { v: 2 } } });
    expect(tallies.has("/other")).toBe(false);
    stop();
    expect(unsubscribe).toHaveBeenCalled();
  });
});

describe("configPaths", () => {
  it("finds the message paths on known topics anywhere in a config", () => {
    const config = {
      title: "Speed",
      paths: [{ value: "/odom.twist.linear.x", label: "x" }, { value: "/odom.pose" }],
      topic: "/camera",
      other: "/not/a/topic",
    };
    expect(configPaths(config, new Set(["/odom", "/camera"]))).toEqual([
      "/odom.twist.linear.x",
      "/odom.pose",
      "/camera",
    ]);
  });
});

describe("clipReport", () => {
  it("says per panel how many messages its paths got and the last value, or that none came", () => {
    const tallies = new Map([
      ["/odom", { count: 12, last: event("/odom", { twist: { x: 3.5 } }) }],
      ["/camera", { count: 30, last: event("/camera", { data: new Uint8Array(4) }) }],
    ]);
    expect(
      clipReport(
        [
          { label: "Plot (Plot!a)", paths: ["/odom.twist.x", "/odom.missing"] },
          { label: "Image (made for the clip)", paths: ["/camera"] },
          { label: "Gauge (Gauge!b)", paths: ["/empty.value"] },
          { label: "Notes (Notes!c)", paths: [] },
        ],
        tallies,
      ),
    ).toBe(
      [
        "What each panel got during the clip:",
        "- Plot (Plot!a): /odom.twist.x: 12 messages, last 3.5; /odom.missing: 12 messages, the last one has no value at this path",
        '- Image (made for the clip): /camera: 30 messages, last {"data":"<Uint8Array length 4>"}',
        "- Gauge (Gauge!b): /empty.value: no messages during the clip, so it showed no new data",
        "- Notes (Notes!c): no message paths in its config, so nothing to check",
      ].join("\n"),
    );
  });
});
