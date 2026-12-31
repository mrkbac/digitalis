// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo, useState } from "react";

import {
  expressionPaths,
  FLOAT64_STRUCTURE,
  parseMessagePath,
  pointSelection,
  pointsOf,
  POINT_CLOUD_FIELDS,
  POINTS,
  MessagePathStructureItemMessage,
} from "@digitalis/message-path";
import * as PanelAPI from "@digitalis/suite-base/PanelAPI";
import { MessageEvent, SubscribePayload } from "@digitalis/suite-base/players/types";

type PointFields = {
  topic: string;
  schemaName: string;
  names: readonly string[];
  /** The path also reads the points of another topic, whose fields can differ */
  hasOtherTopics?: boolean;
};

const restore = (): undefined => undefined;

/** The topics whose `points` the path reads */
function pointsTopics(path: string): string[] {
  const parsed = parseMessagePath(path);
  const first = parsed?.messagePath[0];
  const operands =
    first?.type === "expression" ? [...expressionPaths(first.expression)] : parsed ? [parsed] : [];
  const names = operands
    .filter(({ messagePath: [part] }) => part?.type === "name" && part.name === POINTS)
    .map(({ topicName }) => topicName);
  return [...new Set(names)];
}

/**
 * The names of the fields that the points in `path` have. Only a message tells, so this reads one
 * of its topic, and only while a path to its points is shown.
 */
export function usePointFields(path: string): PointFields | undefined {
  const [known, setKnown] = useState<PointFields>();
  const [topic, other] = useMemo(() => pointsTopics(path), [path]);
  const hasOtherTopics = other != undefined;
  const isKnown = topic == undefined || known?.topic === topic;
  const topics = useMemo(
    (): SubscribePayload[] =>
      isKnown
        ? []
        : [
            {
              topic,
              fields: [...POINT_CLOUD_FIELDS],
              samplingRequest: { mode: "latest-per-render-tick" },
            },
          ],
    [isKnown, topic],
  );
  const addMessages = useCallback(
    (previous: PointFields | undefined, messages: readonly MessageEvent[]) => {
      for (const { topic: messageTopic, schemaName, message } of messages) {
        const points =
          typeof message === "object" && message != undefined ? pointsOf(message) : undefined;
        const layout = pointSelection(points)?.layout;
        if (layout) {
          return { topic: messageTopic, schemaName, names: [...layout.columns.keys()] };
        }
      }
      return previous;
    },
    [],
  );
  const found = PanelAPI.useMessageReducer<PointFields | undefined>({
    topics,
    restore,
    addMessages,
  });
  if (found && !isKnown && found.topic === topic) {
    setKnown(found);
  }
  return useMemo(
    () => (known && known.topic === topic ? { ...known, hasOtherTopics } : undefined),
    [known, topic, hasOtherTopics],
  );
}

/** `structures` in which the points of a schema have these fields, and no others if that is sure */
export function withPointFields(
  structures: Record<string, MessagePathStructureItemMessage>,
  { schemaName, names, hasOtherTopics = false }: PointFields,
): Record<string, MessagePathStructureItemMessage> {
  const structure = structures[schemaName];
  if (structure?.nextByName[POINTS]?.structureType !== "array") {
    return structures;
  }
  const nextByName = Object.fromEntries(names.map((name) => [name, FLOAT64_STRUCTURE]));
  const next = {
    structureType: "message",
    datatype: "",
    isOpen: hasOtherTopics,
    nextByName,
  } as const;
  const points = { structureType: "array", datatype: "", next } as const;
  return {
    ...structures,
    [schemaName]: { ...structure, nextByName: { ...structure.nextByName, [POINTS]: points } },
  };
}
