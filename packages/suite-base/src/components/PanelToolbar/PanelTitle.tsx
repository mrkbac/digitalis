// SPDX-License-Identifier: MPL-2.0

import { useContext, useMemo } from "react";

import {
  ContextInternal,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import { TextWithTopics } from "@digitalis/suite-base/components/TopicName";

const selectSortedTopics = (ctx: MessagePipelineContext) => ctx.sortedTopics;

function TitleWithKnownTopics({ title }: { title: string }): React.JSX.Element {
  const topics = useMessagePipeline(selectSortedTopics);
  const topicNames = useMemo(() => new Set(topics.map((topic) => topic.name)), [topics]);
  return <TextWithTopics text={title} topicNames={topicNames} />;
}

/** A panel title with its topics and message paths in color. */
export function PanelTitle({ title }: { title: string }): React.JSX.Element {
  // Toolbars can render outside a player (e.g. the panel guide); then every word that starts
  // with "/" is read as a message path.
  const hasPipeline = useContext(ContextInternal) != undefined;
  return hasPipeline ? <TitleWithKnownTopics title={title} /> : <TextWithTopics text={title} />;
}
