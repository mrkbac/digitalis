// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { createContext, useCallback, useContext } from "react";
import { create } from "zustand";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import PanelContext, { COPY_ID_SUFFIX } from "@digitalis/suite-base/components/PanelContext";

type Reader = { panelId: string; topics: readonly string[] };

/** The topics that panels read, by subscriber: a panel can have several. */
export const usePanelTopicsStore = create<{ readers: ReadonlyMap<string, Reader> }>(() => ({
  readers: new Map(),
}));

function setReader(subscriberId: string, reader: Reader | undefined): void {
  const { readers } = usePanelTopicsStore.getState();
  if (_.isEqual(readers.get(subscriberId), reader)) {
    return;
  }
  const next = new Map(readers);
  if (reader) {
    next.set(subscriberId, reader);
  } else {
    next.delete(subscriberId);
  }
  usePanelTopicsStore.setState({ readers: next });
}

/** The topic list's name of a topic that a panel reads: they differ while recordings are compared. */
export const ListedTopicName = createContext((topic: string) => topic);

const selectSetSubscriptions = (ctx: MessagePipelineContext) => ctx.setSubscriptions;

/**
 * The message pipeline's `setSubscriptions`, which also notes the topics for the panel it is called
 * in, if any, so that the topic list can name the panels that read a topic.
 */
export function useSetSubscriptions(): MessagePipelineContext["setSubscriptions"] {
  const setSubscriptions = useMessagePipeline(selectSetSubscriptions);
  const panelId = useContext(PanelContext)?.id.replace(COPY_ID_SUFFIX, "");
  const toListedName = useContext(ListedTopicName);
  return useCallback(
    (subscriberId, payloads) => {
      setSubscriptions(subscriberId, payloads);
      if (panelId != undefined) {
        const topics = _.uniq(payloads.map(({ topic }) => toListedName(topic))).sort();
        setReader(subscriberId, topics.length > 0 ? { panelId, topics } : undefined);
      }
    },
    [panelId, setSubscriptions, toListedName],
  );
}

/** The panels that read each topic. */
export function panelIdsByTopic(
  readers: ReadonlyMap<string, Reader>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const result = new Map<string, Set<string>>();
  for (const { panelId, topics } of readers.values()) {
    for (const topic of topics) {
      result.set(topic, (result.get(topic) ?? new Set()).add(panelId));
    }
  }
  return result;
}
