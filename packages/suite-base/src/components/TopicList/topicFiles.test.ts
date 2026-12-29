// SPDX-License-Identifier: MPL-2.0

import { RecordingFileInfo } from "@digitalis/suite-base/players/types";

import { filesByTopic, withTopicFiles } from "./topicFiles";

function file(name: string, topics: string[], hiddenTopics: string[] = []): RecordingFileInfo {
  return {
    name,
    hiddenTopics,
    library: "",
    channels: topics.map((topic, id) => ({ id, topic, messageEncoding: "json", metadata: {} })),
    schemaCount: 0,
    compression: [],
    attachments: [],
  };
}

const files = [
  file("a.mcap", ["/tf", "/imu", "/tf"], ["/tf"]),
  file("b.mcap", ["/gps"]),
  file("c.mcap", ["/tf"]),
];

it("lists the files of the topics that several files have", () => {
  expect([...filesByTopic(files)]).toEqual([
    [
      "/tf",
      [
        { index: 0, name: "a.mcap", isShown: false, appliesFromStart: false },
        { index: 2, name: "c.mcap", isShown: true, appliesFromStart: false },
      ],
    ],
  ]);
});

it("hides a topic in the files that aren't chosen and keeps other hidden topics", () => {
  expect(withTopicFiles(files, "/tf", new Set([0]))).toEqual([[], [], ["/tf"]]);
  expect(withTopicFiles([file("a", ["/tf", "/imu"], ["/imu"])], "/tf", new Set())).toEqual([
    ["/imu", "/tf"],
  ]);
});
