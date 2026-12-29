// SPDX-License-Identifier: MPL-2.0

import { MessageDefinition } from "@foxglove/message-definition";

import { quoteFieldNameIfNeeded, quoteTopicNameIfNeeded } from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { Topic } from "@digitalis/suite-base/players/types";

import { TopicListRow } from "./groupTopicListItems";

/** Whether a row can be unfolded, and is. Undefined for one without fields. */
export type Unfolding = "folded" | "unfolded" | undefined;

type Datatypes = Immutable<Map<string, MessageDefinition>>;

/**
 * Adds the fields of the unfolded topics below them, one level at a time. `isUnfolded` takes a
 * message path. Fields that a search found are replaced, as all fields are there now.
 */
export function unfoldTopics(
  rows: readonly TopicListRow[],
  datatypes: Datatypes,
  isUnfolded: (path: string) => boolean,
): TopicListRow[] {
  const result: TopicListRow[] = [];
  let unfoldedTopic: string | undefined;
  for (const row of rows) {
    if (row.type !== "topic") {
      const isReplaced =
        unfoldedTopic != undefined &&
        row.type === "schema" &&
        row.item.item.topic.name === unfoldedTopic;
      if (!isReplaced) {
        result.push(row);
      }
      continue;
    }
    const topic = row.item.item;
    const fields = fieldsOf(topic.schemaName, datatypes);
    const isOpen = fields.length > 0 && isUnfolded(quoteTopicNameIfNeeded(topic.name));
    unfoldedTopic = isOpen ? topic.name : undefined;
    result.push(fields.length > 0 ? { ...row, unfolding: isOpen ? "unfolded" : "folded" } : row);
    if (isOpen) {
      addFields(result, {
        topic,
        schemaName: topic.schemaName,
        suffix: "",
        keys: [],
        depth: (row.depth ?? 0) + 1,
        datatypes,
        isUnfolded,
      });
    }
  }
  return result;
}

function fieldsOf(
  schemaName: string | undefined,
  datatypes: Datatypes,
): Immutable<MessageDefinition["definitions"]> {
  const definitions = schemaName != undefined ? datatypes.get(schemaName)?.definitions : undefined;
  return definitions?.filter(({ isConstant }) => isConstant !== true) ?? [];
}

function addFields(
  result: TopicListRow[],
  parent: {
    topic: Topic;
    schemaName: string | undefined;
    suffix: string;
    keys: readonly string[];
    depth: number;
    datatypes: Datatypes;
    isUnfolded: (path: string) => boolean;
  },
): void {
  const { topic, depth, datatypes, isUnfolded } = parent;
  const topicPath = quoteTopicNameIfNeeded(topic.name);
  for (const { name, type, isArray, isComplex } of fieldsOf(parent.schemaName, datatypes)) {
    const pathSuffix = `${parent.suffix}.${quoteFieldNameIfNeeded(name)}`;
    const fullPath = topicPath + pathSuffix;
    const keys = [...parent.keys, name];
    const hasFields = isComplex === true && fieldsOf(type, datatypes).length > 0;
    const isOpen = hasFields && isUnfolded(fullPath);
    result.push({
      type: "schema",
      depth,
      label: name,
      keys,
      unfolding: hasFields ? (isOpen ? "unfolded" : "folded") : undefined,
      item: {
        item: {
          topic,
          suffix: {
            pathSuffix,
            type: isArray === true ? `${type}[]` : type,
            isLeaf: isComplex !== true,
          },
          fullPath,
          offset: topicPath.length,
        },
        score: 0,
        positions: new Set(),
        start: 0,
        end: 0,
      },
    });
    if (isOpen) {
      addFields(result, {
        ...parent,
        schemaName: type,
        suffix: isArray === true ? `${pathSuffix}[:]` : pathSuffix,
        keys,
        depth: depth + 1,
      });
    }
  }
}

/** The values of a field: one, or for a field inside a list those of the first `limit` items. */
export function fieldValues(message: unknown, keys: readonly string[], limit: number): unknown[] {
  let values = [message];
  for (const key of keys) {
    values = values
      .flatMap((value) => (Array.isArray(value) ? (value as unknown[]).slice(0, limit) : [value]))
      .slice(0, limit)
      .map((value) =>
        typeof value === "object" && value != undefined
          ? (value as Record<string, unknown>)[key]
          : undefined,
      );
  }
  return values;
}
