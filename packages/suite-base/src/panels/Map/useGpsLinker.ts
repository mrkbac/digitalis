// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useDeepMemo } from "@digitalis/hooks";
import { MessageEvent, Topic } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { isTransformSchema } from "@digitalis/suite-base/panels/TransformTree/transforms";

import { NavMessage } from "./features";
import { GpsLinker } from "./gpsLink";
import { expandLocationFixes, isFixSchema, isSupportedSchema, isValidMapMessage } from "./support";

/** Live transforms arrive all the time; the link only changes slowly. */
const LIVE_UPDATE_MS = 2000;

type LinkTopic = { name: string; schemaName: string };

const NO_TOPICS: LinkTopic[] = [];

export type GpsLinkerState = {
  /** A new object whenever more was read, undefined while a recording's transforms are read. */
  current: { linker: GpsLinker } | undefined;
  /** Topics whose live messages `addLive` needs. */
  liveTopics: readonly LinkTopic[];
  addLive: (events: readonly MessageEvent[]) => void;
};

function addTo(linker: GpsLinker, events: readonly MessageEvent[]) {
  linker.add(events);
  linker.addFixes(
    expandLocationFixes(events).filter(
      (event): event is NavMessage => isFixSchema(event.schemaName) && isValidMapMessage(event),
    ),
  );
}

/**
 * Reads all transforms and GPS fixes of the data source while `isEnabled`, hidden GPS topics
 * included, to place topics that are in the robot's own frames.
 */
export function useGpsLinker(
  context: BuiltinPanelExtensionContext,
  topics: readonly Topic[],
  { isEnabled }: { isEnabled: boolean },
): GpsLinkerState {
  const [current, setCurrent] = useState<{ linker: GpsLinker }>();
  const linkerRef = useRef<GpsLinker>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isLive = context.seekPlayback == undefined;

  const linkTopics = useDeepMemo(
    isEnabled
      ? topics.flatMap(({ name, schemaName, convertibleTo }): LinkTopic[] => {
          if (isTransformSchema(schemaName) || isFixSchema(schemaName)) {
            return [{ name, schemaName }];
          }
          // As the map reads the topic, see `eligibleTopics`
          const converted = isSupportedSchema(schemaName)
            ? undefined
            : convertibleTo?.find(isSupportedSchema);
          return converted != undefined && isFixSchema(converted)
            ? [{ name, schemaName: converted }]
            : [];
        })
      : NO_TOPICS,
  );

  useLayoutEffect(() => {
    if (linkTopics.length === 0) {
      // Nothing to read: say so instead of waiting
      setCurrent(isEnabled ? { linker: new GpsLinker() } : undefined);
      return () => {
        setCurrent(undefined);
      };
    }
    const linker = new GpsLinker();
    linkerRef.current = linker;
    const pending = new Set(isLive ? [] : linkTopics.map((topic) => topic.name));
    let isCancelled = false;
    if (isLive) {
      setCurrent({ linker });
    }
    const unsubscribes = linkTopics.map((topic) =>
      context.unstable_subscribeMessageRange({
        topic: topic.name,
        convertTo: topic.schemaName,
        liveHistory: true,
        onNewRangeIterator: async (iterator) => {
          for await (const batch of iterator) {
            if (isCancelled) {
              return;
            }
            addTo(linker, batch);
          }
          pending.delete(topic.name);
          // Placed once everything is read, so nothing shifts while a recording loads
          if (!isCancelled && pending.size === 0) {
            setCurrent({ linker });
          }
        },
      }),
    );
    return () => {
      isCancelled = true;
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
      linkerRef.current = undefined;
      setCurrent(undefined);
    };
  }, [context, isEnabled, isLive, linkTopics]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [],
  );

  const addLive = useCallback((events: readonly MessageEvent[]) => {
    const linker = linkerRef.current;
    if (!linker) {
      return;
    }
    addTo(linker, events);
    timer.current ??= setTimeout(() => {
      timer.current = undefined;
      setCurrent((prev) => (prev?.linker === linker ? { linker } : prev));
    }, LIVE_UPDATE_MS);
  }, []);

  return { current, liveTopics: isLive ? linkTopics : NO_TOPICS, addLive };
}
