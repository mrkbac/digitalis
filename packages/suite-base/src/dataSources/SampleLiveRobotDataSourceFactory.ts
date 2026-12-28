// SPDX-License-Identifier: MPL-2.0

import { IDataSourceFactory } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { LIVE_ROBOT_SOURCE_ID } from "@digitalis/suite-base/dataSources/constants";
import { loadFoxgloveWebSocketPlayer } from "@digitalis/suite-base/dataSources/playerModules";
import { Player } from "@digitalis/suite-base/players/types";

/** A robot that is simulated in this browser and reached like any other live robot. */
export default class SampleLiveRobotDataSourceFactory implements IDataSourceFactory {
  public id: string = LIVE_ROBOT_SOURCE_ID;
  public type: IDataSourceFactory["type"] = "sample";
  public displayName = "Demo: live robot";
  public iconName: IDataSourceFactory["iconName"] = "Flow";
  public hidden = true;
  // Loaded with the robot, so that neither weighs on startup
  public sampleLayout?: IDataSourceFactory["sampleLayout"];
  public sampleLayoutVersion?: number;

  public async initialize(): Promise<Player | undefined> {
    const [FoxgloveWebSocketPlayer, { createLiveRobotBackend }, layout] = await Promise.all([
      loadFoxgloveWebSocketPlayer(),
      import("@digitalis/suite-base/liveRobot/liveRobotBackend"),
      import("@digitalis/suite-base/liveRobot/layout"),
    ]);
    this.sampleLayout = layout.liveRobotLayout;
    this.sampleLayoutVersion = layout.LIVE_ROBOT_LAYOUT_VERSION;
    return new FoxgloveWebSocketPlayer({
      url: "Demo",
      sourceId: this.id,
      transport: createLiveRobotBackend(),
      // A demo must not fill the disk or push out recordings of real robots
      isRecorded: false,
    });
  }
}
