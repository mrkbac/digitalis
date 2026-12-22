// SPDX-License-Identifier: MPL-2.0

import { PlayerState } from "@digitalis/suite-base/players/types";

import { LIDAR_SCAN_TOPIC, LidarScanPlayer } from "./LidarScanPlayer";

describe("LidarScanPlayer", () => {
  it("sends the scan only after the previous state was rendered", async () => {
    const states: PlayerState[] = [];
    const renders: (() => void)[] = [];
    const player = new LidarScanPlayer();
    player.setListener(async (state) => {
      states.push(state);
      await new Promise<void>((resolve) => renders.push(resolve));
    });

    // The panel subscribes while the first state is still rendering
    player.setSubscriptions([{ topic: LIDAR_SCAN_TOPIC }]);
    await vi.waitFor(() => {
      expect(states).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(states).toHaveLength(1);

    renders.shift()!();
    await vi.waitFor(() => {
      expect(states).toHaveLength(2);
    });
    const messages = states[1]!.activeData!.messages;
    expect(messages.map(({ topic }) => topic)).toEqual([LIDAR_SCAN_TOPIC]);
    renders.shift()!();
  });

  // Panels are set up again whenever the capabilities change identity, which subscribes again
  it("keeps one capabilities array across states", async () => {
    const states: PlayerState[] = [];
    const player = new LidarScanPlayer();
    player.setListener(async (state) => {
      states.push(state);
    });

    player.setSubscriptions([{ topic: LIDAR_SCAN_TOPIC }]);
    player.setSubscriptions([{ topic: LIDAR_SCAN_TOPIC }]);

    await vi.waitFor(() => {
      expect(states.length).toBeGreaterThanOrEqual(2);
    });
    expect(states[1]!.capabilities).toBe(states[0]!.capabilities);
  });

  it("still sends a later scan after a delivery failed", async () => {
    const states: PlayerState[] = [];
    let calls = 0;
    const player = new LidarScanPlayer();
    player.setListener(async (state) => {
      calls++;
      if (calls === 1) {
        throw new Error("rejected");
      }
      states.push(state);
    });

    player.setSubscriptions([{ topic: LIDAR_SCAN_TOPIC }]);

    await vi.waitFor(() => {
      expect(states).toHaveLength(1);
    });
    expect(states[0]!.activeData!.messages).toHaveLength(1);
  });
});
