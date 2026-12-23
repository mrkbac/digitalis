// SPDX-License-Identifier: MPL-2.0

import { TopicName } from "@digitalis/suite-base/components/TopicName";

import { useStyles } from "./HighlightedMessagePath.style";
import { messagePathTokens, topicOfToken } from "./messagePathTokens";

/** A message path or expression in syntax colors, with its topics in their usual colors. */
export function HighlightedMessagePath({ path }: { path: string }): React.JSX.Element {
  const { classes } = useStyles();
  return (
    <>
      {messagePathTokens(path).map(({ kind, text, start }) => {
        if (kind === "topic") {
          return <TopicName key={start} name={text} colorName={topicOfToken(text)} />;
        }
        return (
          <span
            key={start}
            className={kind === "field" || kind === "text" ? undefined : classes[kind]}
          >
            {text}
          </span>
        );
      })}
    </>
  );
}
