// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { validateNavPath } from "./PoseArrays";
import type { Renderer } from "../Renderer";
import type { PartialMessageEvent } from "../SceneExtension";
import type { NavPath } from "../ros";

function makeRenderer() {
  const addToTopic = vi.fn();
  const renderer = {
    normalizeFrameId: (id: string) => id,
    settings: { errors: { addToTopic } },
  } as unknown as Renderer;
  return { renderer, addToTopic };
}

function pathEvent(poseFrames: string[]): PartialMessageEvent<NavPath> {
  return {
    topic: "/path",
    receiveTime: { sec: 0, nsec: 0 },
    message: {
      header: { frame_id: "map" },
      poses: poseFrames.map((frame_id) => ({ header: { frame_id } })),
    },
  } as unknown as PartialMessageEvent<NavPath>;
}

describe("validateNavPath", () => {
  it("accepts poses that leave frame_id empty, inheriting the path frame", () => {
    // Given a path in "map" whose poses omit their frame_id
    const { renderer, addToTopic } = makeRenderer();

    // When validating
    const valid = validateNavPath(pathEvent(["", "map", ""]), renderer);

    // Then the path is drawn and no error is reported
    expect(valid).toBe(true);
    expect(addToTopic).not.toHaveBeenCalled();
  });

  it("rejects poses in a different non-empty frame", () => {
    // Given a path in "map" with one pose in "odom"
    const { renderer, addToTopic } = makeRenderer();

    // When validating
    const valid = validateNavPath(pathEvent(["", "odom"]), renderer);

    // Then the path is rejected with a mismatch error
    expect(valid).toBe(false);
    expect(addToTopic).toHaveBeenCalledWith(
      "/path",
      expect.any(String),
      'Path poses must all have the same frame_id. "map" != "odom"',
    );
  });
});
