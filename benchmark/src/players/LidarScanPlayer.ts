// SPDX-License-Identifier: MPL-2.0

import * as rostime from "@foxglove/rostime";

import Log from "@digitalis/log";
import { MessageEvent } from "@digitalis/suite";
import {
  Player,
  PlayerPresence,
  SubscribePayload,
  Topic,
} from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { BenchmarkPlayerBase } from "./BenchmarkPlayerBase";

const log = Log.getLogger(__filename);

export const LIDAR_SCAN_TOPIC = "lidar_scan";
const RINGS = 128;
const AZIMUTHS = 2048;
const STRIDE = 16;

/**
 * xyz of one scan of a 128-beam spinning lidar (262,144 points) in a walled room with a floor, so
 * near points cover the screen the way a real scan does
 */
export function lidarScanPositions(): Float32Array {
  const positions = new Float32Array(RINGS * AZIMUTHS * 3);
  const sensorHeight = 1;
  const halfRoom = 30;
  for (let ring = 0; ring < RINGS; ring++) {
    const elevation = ((-25 + (40 * ring) / (RINGS - 1)) * Math.PI) / 180;
    for (let a = 0; a < AZIMUTHS; a++) {
      const azimuth = (2 * Math.PI * a) / AZIMUTHS;
      const dx = Math.cos(elevation) * Math.cos(azimuth);
      const dy = Math.cos(elevation) * Math.sin(azimuth);
      const dz = Math.sin(elevation);
      // Nearest of the floor and the four walls
      const toFloor = dz < 0 ? sensorHeight / -dz : Infinity;
      const toWall = halfRoom / Math.max(Math.abs(dx), Math.abs(dy));
      const range = Math.min(toFloor, toWall);
      positions.set([dx * range, dy * range, dz * range], (ring * AZIMUTHS + a) * 3);
    }
  }
  return positions;
}

/** {@link lidarScanPositions} as a point cloud message with an intensity field */
export function makeLidarScan(stamp: rostime.Time): Record<string, unknown> {
  const positions = lidarScanPositions();
  const data = new Uint8Array(RINGS * AZIMUTHS * STRIDE);
  const view = new DataView(data.buffer);
  for (let i = 0; i < RINGS * AZIMUTHS; i++) {
    view.setFloat32(i * STRIDE, positions[i * 3]!, true);
    view.setFloat32(i * STRIDE + 4, positions[i * 3 + 1]!, true);
    view.setFloat32(i * STRIDE + 8, positions[i * 3 + 2]!, true);
    view.setFloat32(i * STRIDE + 12, i % 256, true);
  }
  return {
    timestamp: stamp,
    frame_id: "sensor",
    pose: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    point_stride: STRIDE,
    fields: [
      { name: "x", offset: 0, type: 7 },
      { name: "y", offset: 4, type: 7 },
      { name: "z", offset: 8, type: 7 },
      { name: "intensity", offset: 12, type: 7 },
    ],
    data,
  };
}

// One array for every state: panels are set up again when the capabilities change identity
const CAPABILITIES: string[] = [];

/**
 * Sends a single lidar scan whenever the topic's subscription changes (a remounted panel subscribes
 * again), and nothing in between, like a paused recording
 */
export class LidarScanPlayer extends BenchmarkPlayerBase implements Player {
  readonly #datatypes: RosDatatypes = new Map();
  readonly #stamp = rostime.fromDate(new Date());
  /** The last state delivery: the pipeline rejects a state sent before the last one rendered */
  #delivered: Promise<void> = Promise.resolve();

  protected async run(): Promise<void> {
    await this.#emit([]);
  }

  public override setSubscriptions(subscriptions: SubscribePayload[]): void {
    if (!subscriptions.some(({ topic }) => topic === LIDAR_SCAN_TOPIC)) {
      return;
    }
    this.#emit([
      {
        receiveTime: this.#stamp,
        topic: LIDAR_SCAN_TOPIC,
        message: makeLidarScan(this.#stamp),
        schemaName: "foxglove.PointCloud",
        sizeInBytes: RINGS * AZIMUTHS * STRIDE,
      },
    ]).catch((error: unknown) => {
      log.error(error);
    });
  }

  async #emit(messages: MessageEvent[]): Promise<void> {
    // After a failed delivery too, so a later scan still arrives
    this.#delivered = this.#delivered
      .catch(() => {})
      .then(async () => {
        await this.#deliver(messages);
      });
    await this.#delivered;
  }

  async #deliver(messages: MessageEvent[]): Promise<void> {
    const topics: Topic[] = [{ name: LIDAR_SCAN_TOPIC, schemaName: "foxglove.PointCloud" }];
    await this.listener?.({
      profile: undefined,
      presence: PlayerPresence.PRESENT,
      name: "lidarscan",
      playerId: "lidarscan",
      capabilities: CAPABILITIES,
      progress: {},
      urlState: { sourceId: "lidarscan" },
      activeData: {
        messages,
        totalBytesReceived: 0,
        currentTime: this.#stamp,
        startTime: this.#stamp,
        endTime: this.#stamp,
        isPlaying: false,
        speed: 1,
        lastSeekTime: 1,
        topics,
        topicStats: new Map(),
        datatypes: this.#datatypes,
      },
    });
  }
}
