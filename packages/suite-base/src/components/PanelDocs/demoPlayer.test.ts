// SPDX-License-Identifier: MPL-2.0

import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerState } from "@digitalis/suite-base/players/types";

import { createDemoPlayer } from "./demoPlayer";

function listen(player: ReturnType<typeof createDemoPlayer>): PlayerState[] {
  const states: PlayerState[] = [];
  player.setListener(async (state) => {
    states.push(state);
  });
  return states;
}

describe("createDemoPlayer with a connection", () => {
  it("keeps parameters that panels set", () => {
    const player = createDemoPlayer({ connection: { parameters: new Map([["/speed", 1]]) } });
    const states = listen(player);
    expect(states.at(-1)?.capabilities).toContain(PLAYER_CAPABILITIES.setParameters);

    player.setParameter("/speed", 2);
    expect(states.at(-1)?.activeData?.parameters?.get("/speed")).toBe(2);
  });

  it("sends published messages back to panels subscribed to the topic", () => {
    const player = createDemoPlayer({ connection: {} });
    const states = listen(player);
    player.setPublishers?.([{ topic: "/chatter", schemaName: "std_msgs/String" }]);
    player.setSubscriptions([{ topic: "/chatter" }]);

    player.publish({ topic: "/chatter", msg: { data: "hello" } });
    const messages = states.at(-1)?.activeData?.messages ?? [];
    expect(messages.map((m) => [m.topic, m.schemaName, m.message])).toEqual([
      ["/chatter", "std_msgs/String", { data: "hello" }],
    ]);
    expect(states.at(-1)?.activeData?.topics).toContainEqual({
      name: "/chatter",
      schemaName: "std_msgs/String",
    });
  });

  it("sends a topic's last message to a panel that subscribes later", () => {
    const player = createDemoPlayer({ connection: {} });
    const states = listen(player);
    player.publish({ topic: "/chatter", msg: { data: "first" } });
    expect(states.at(-1)?.activeData?.messages).toEqual([]);

    player.setSubscriptions([{ topic: "/chatter" }]);
    expect(states.at(-1)?.activeData?.messages.map((m) => m.message)).toEqual([{ data: "first" }]);
  });
});
