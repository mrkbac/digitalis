// SPDX-License-Identifier: MPL-2.0

import type { MessageDefinition } from "@foxglove/message-definition";
import { stringify } from "@foxglove/rosmsg";
import { ros2jazzy } from "@foxglove/rosmsg-msgs-common";
import { MessageWriter } from "@foxglove/rosmsg2-serialization";

const DEFINITIONS: Record<string, MessageDefinition | undefined> = ros2jazzy;

export type SchemaName = keyof typeof ros2jazzy;

/** A type's definition, followed by those of the types it uses. */
function definitionsOf(type: SchemaName): MessageDefinition[] {
  const names = new Set<string>([type]);
  // Grows while it is walked
  for (const name of names) {
    for (const field of DEFINITIONS[name]!.definitions) {
      if (field.isComplex === true) {
        names.add(field.type);
      }
    }
  }
  const [main, ...used] = Array.from(names, (name) => DEFINITIONS[name]!);
  return [{ definitions: main!.definitions }, ...used];
}

/** A message's definition as ROS writes it into recordings. */
export const schemaText = (type: SchemaName): string => stringify(definitionsOf(type));

export function createWriter(type: SchemaName): (message: unknown) => Uint8Array {
  const writer = new MessageWriter(definitionsOf(type));
  return (message) => writer.writeMessage(message);
}

/** "sensor_msgs/PointCloud2" as ROS 2 names it: "sensor_msgs/msg/PointCloud2". */
export const ros2Name = (type: SchemaName): string => type.replace("/", "/msg/");
