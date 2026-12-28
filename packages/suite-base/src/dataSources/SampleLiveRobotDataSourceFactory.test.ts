// SPDX-License-Identifier: MPL-2.0

import SampleLiveRobotDataSourceFactory from "@digitalis/suite-base/dataSources/SampleLiveRobotDataSourceFactory";
import { createLiveRobotBackend } from "@digitalis/suite-base/liveRobot/liveRobotBackend";
import FoxgloveWebSocketPlayer from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer";

vi.mock("@digitalis/suite-base/liveRobot/liveRobotBackend");

describe("SampleLiveRobotDataSourceFactory", () => {
  it("connects the ordinary live player to the robot and brings its layout", async () => {
    const dispose = vi.fn();
    const socket = { protocol: "", send: vi.fn(), close: vi.fn() };
    const open = vi.fn().mockReturnValue(socket);
    vi.mocked(createLiveRobotBackend).mockReturnValue({ open, dispose });
    const factory = new SampleLiveRobotDataSourceFactory();
    // Not part of the startup code
    expect(factory.sampleLayout).toBeUndefined();

    const player = await factory.initialize();
    expect(player).toBeInstanceOf(FoxgloveWebSocketPlayer);
    expect(open).toHaveBeenCalledTimes(1);

    const { configById, layout } = factory.sampleLayout!;
    const inLayout = JSON.stringify(layout);
    for (const id of Object.keys(configById)) {
      expect(inLayout).toContain(`"${id}"`);
    }
    player!.close();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
