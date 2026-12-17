// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  findCalibrationTopic,
  getTopicMatchPrefix,
  nextCalibrationTopic,
  sortPrefixMatchesToFront,
} from "./topicPrefixMatching";

describe("getTopicMatchPrefix", () => {
  it("returns up until the last / if topic follows ROS naming conventions", () => {
    expect(getTopicMatchPrefix("/a/image_raw")).toBe("/a/");
    expect(getTopicMatchPrefix("/a/")).toBe(undefined);
    expect(getTopicMatchPrefix("ab/c")).toBe("ab/");
  });
});

describe("sortPrefixMatchesToFront", () => {
  it("sorts items with matching prefix to the front", () => {
    const array = [
      { topic: "/a/annotations" },
      { topic: "/b/annotations" },
      { topic: "/a/camera_info" },
      { topic: "/a/annotations2" },
    ];
    sortPrefixMatchesToFront(array, "/a/image_raw", (item) => item.topic);
    expect(array).toEqual([
      { topic: "/a/annotations" },
      { topic: "/a/camera_info" },
      { topic: "/a/annotations2" },
      { topic: "/b/annotations" },
    ]);
  });
});

describe("findCalibrationTopic", () => {
  const calibrations = ["/camera_info", "/cam/rear/camera_info", "/cam/front/camera_info"];

  it("matches a calibration in a namespace containing the image topic", () => {
    expect(findCalibrationTopic("/cam/front/image_raw/compressed", calibrations)).toBe(
      "/cam/front/camera_info",
    );
    expect(findCalibrationTopic("/cam/front/image_raw", calibrations)).toBe(
      "/cam/front/camera_info",
    );
  });

  it("prefers the deepest namespace and ignores root-level and sibling calibrations", () => {
    expect(findCalibrationTopic("/cam/front/image", ["/cam/camera_info", ...calibrations])).toBe(
      "/cam/front/camera_info",
    );
    expect(findCalibrationTopic("/cam/side/image", calibrations)).toBeUndefined();
  });

  it("matches a calibration in or below the image topic's namespace", () => {
    expect(findCalibrationTopic("/cam/image", ["/cam/info/camera_info"])).toBe(
      "/cam/info/camera_info",
    );
    expect(findCalibrationTopic("/image", ["/camera_info"])).toBeUndefined();
  });

  it("matches the calibration under an image topic that is its camera's namespace", () => {
    const cameraInfos = ["/cam/a/camera_info", "/cam/b/camera_info", "/cam/b/raw_calibration"];
    expect(findCalibrationTopic("/cam/b", cameraInfos)).toBe("/cam/b/camera_info");
  });

  it("never picks another camera's calibration", () => {
    const images = ["/cam/a", "/cam/b", "/cam/c/image"];
    const cameraInfos = ["/cam/a/camera_info", "/cam/c/camera_info"];
    expect(findCalibrationTopic("/cam/b", cameraInfos, images)).toBeUndefined();
    expect(findCalibrationTopic("/cam/image", cameraInfos, images)).toBeUndefined();
    expect(
      nextCalibrationTopic({
        imageTopic: "/cam/b",
        prevImageTopic: "/cam/a",
        prevCalibrationTopic: "/cam/a/camera_info",
        calibrationTopics: cameraInfos,
        imageTopics: images,
      }),
    ).toBeUndefined();
  });

  it("drops an automatic pick when the camera it belongs to appears later", () => {
    // /cam/b auto-picked /cam/a/camera_info before the /cam/a image topic was advertised
    expect(
      nextCalibrationTopic({
        imageTopic: "/other/image",
        prevImageTopic: "/cam/b",
        prevCalibrationTopic: "/cam/a/camera_info",
        calibrationTopics: ["/cam/a/camera_info"],
        imageTopics: ["/cam/a", "/cam/b", "/other/image"],
      }),
    ).toBeUndefined();
  });
});

describe("nextCalibrationTopic", () => {
  const calibrationTopics = ["/cam/front/camera_info", "/cam/rear/camera_info"];
  const next = (
    prevImageTopic?: string,
    prevCalibrationTopic?: string,
    imageTopic = "/cam/rear/image",
  ) =>
    nextCalibrationTopic({ imageTopic, prevImageTopic, prevCalibrationTopic, calibrationTopics });

  it("picks the matching calibration for the first image topic", () => {
    expect(next(undefined, undefined)).toBe("/cam/rear/camera_info");
  });

  it("keeps no calibration when the user chose none", () => {
    expect(next("/cam/front/image", undefined)).toBeUndefined();
  });

  it("picks the match when the previous image had no calibration to choose", () => {
    expect(next("/other/image", undefined)).toBe("/cam/rear/camera_info");
  });

  it("follows the camera when the calibration was paired with the previous image", () => {
    expect(next("/cam/front/image", "/cam/front/camera_info")).toBe("/cam/rear/camera_info");
    expect(next("/cam/front/image", "/cam/front/camera_info", "/other/image")).toBeUndefined();
  });

  it("keeps a hand-picked calibration unless the new image has its own", () => {
    expect(next("/x/image", "/cam/front/camera_info", "/other/image")).toBe(
      "/cam/front/camera_info",
    );
    expect(next("/x/image", "/cam/front/camera_info")).toBe("/cam/rear/camera_info");
    expect(
      nextCalibrationTopic({
        imageTopic: "/other/image",
        prevImageTopic: "/cam/front/image",
        prevCalibrationTopic: "/cam/camera_info",
        calibrationTopics: ["/cam/camera_info", ...calibrationTopics],
      }),
    ).toBe("/cam/camera_info");
  });
});
