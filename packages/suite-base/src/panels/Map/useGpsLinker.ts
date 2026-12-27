// SPDX-License-Identifier: MPL-2.0

import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { useDeepMemo } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { MessageEvent, Topic } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import {
  LiveHistoryRead,
  takeLive,
} from "@digitalis/suite-base/components/PanelExtensionAdapter/LiveHistoryRead";
import { isTransformSchema } from "@digitalis/suite-base/panels/TransformTree/transforms";

import { NavMessage } from "./features";
import { GpsLinker } from "./gpsLink";
import { expandLocationFixes, isFixSchema, isSupportedSchema, isValidMapMessage } from "./support";

const log = Logger.getLogger(__filename);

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
  const [liveTopics, setLiveTopics] = useState(NO_TOPICS);
  const linkerRef = useRef<GpsLinker>(undefined);
  /** The live topics, with the read of what the session kept of them. */
  const liveReadsRef = useRef<ReadonlyMap<string, LiveHistoryRead>>(new Map());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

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
    // Recorded topics that aren't read yet
    const pending = new Set(linkTopics.map((topic) => topic.name));
    const recorded = new Set<string>();
    const liveReads = new Map<string, LiveHistoryRead>();
    liveReadsRef.current = liveReads;
    let isCancelled = false;
    let problem: string | undefined;
    // Placed once everything is read, so nothing shifts while a recording loads
    const publish = () => {
      if (!isCancelled && pending.size === 0) {
        setCurrent({ linker: problem != undefined ? new GpsLinker(problem) : linker });
      }
    };
    const unsubscribes = linkTopics.map((topic) => {
      const live = new LiveHistoryRead();
      const unsubscribe = context.unstable_subscribeMessageRange({
        topic: topic.name,
        convertTo: topic.schemaName,
        liveHistory: true,
        // Placing by a part of the recording could look right and be wrong
        rethrowErrors: true,
        onNewRangeIterator: async (iterator, info) => {
          const isRecorded = info?.liveHistory !== true;
          if (isRecorded) {
            recorded.add(topic.name);
          } else {
            liveReads.set(topic.name, live);
          }
          try {
            for await (const batch of iterator) {
              if (isCancelled) {
                return;
              }
              live.read(batch);
              addTo(linker, batch);
            }
          } catch (error) {
            log.error(`Reading ${topic.name} failed:`, error);
            if (isRecorded) {
              problem = `Reading ${topic.name} failed, so it can't be used for placing`;
            }
          }
          if (!isRecorded) {
            addTo(linker, live.end());
          }
          pending.delete(topic.name);
          publish();
        },
      });
      // Ranges start at once, if there are any. Without a recording, live messages count from now on
      if (!recorded.has(topic.name)) {
        pending.delete(topic.name);
        if (!liveReads.has(topic.name)) {
          live.end();
          liveReads.set(topic.name, live);
        }
      }
      return unsubscribe;
    });
    setLiveTopics(linkTopics.filter(({ name }) => liveReads.has(name)));
    publish();
    return () => {
      isCancelled = true;
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
      clearTimeout(timer.current);
      timer.current = undefined;
      linkerRef.current = undefined;
      liveReadsRef.current = new Map();
      setLiveTopics(NO_TOPICS);
      setCurrent(undefined);
    };
  }, [context, isEnabled, linkTopics]);

  const addLive = useCallback((events: readonly MessageEvent[]) => {
    const linker = linkerRef.current;
    const liveReads = liveReadsRef.current;
    // A recording was read as a whole; its messages come again during playback
    const live = events.filter((event) => liveReads.has(event.topic));
    if (!linker || live.length === 0) {
      return;
    }
    addTo(linker, takeLive(live, liveReads));
    timer.current ??= setTimeout(() => {
      timer.current = undefined;
      setCurrent((prev) => (prev?.linker === linker ? { linker } : prev));
    }, LIVE_UPDATE_MS);
  }, []);

  return { current, liveTopics, addLive };
}
