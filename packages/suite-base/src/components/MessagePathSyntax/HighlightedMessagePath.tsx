// SPDX-License-Identifier: MPL-2.0

import { SourceRange } from "@digitalis/message-path";
import { TopicName } from "@digitalis/suite-base/components/TopicName";

import classes from "./HighlightedMessagePath.module.css";
import { MessagePathToken, messagePathTokens, topicOfToken } from "./messagePathTokens";

type Props = {
  path: string;
  /** The part of `path` that is wrong, drawn in the error color */
  problem?: SourceRange;
  /** Splits another kind of text than a path */
  tokensOf?: (text: string) => MessagePathToken[];
};

/** A message path or expression in syntax colors, with its topics in their usual colors. */
export function HighlightedMessagePath({
  path,
  problem,
  tokensOf = messagePathTokens,
}: Props): React.JSX.Element {
  const tokens = tokensOf(path);
  /** The tokens from `from` to `to`, cut there if one spans it */
  const renderTokens = (from: number, to: number) =>
    tokens.map((token) => {
      const start = Math.max(token.start, from);
      const text = path.slice(start, Math.min(token.start + token.text.length, to));
      return text === "" ? undefined : renderToken(token, start, text);
    });
  const renderToken = (token: MessagePathToken, start: number, text: string) => {
    const { kind } = token;
    if (kind === "topic") {
      const colorName = start === token.start ? topicOfToken(token.text) : text;
      return <TopicName key={start} name={text} colorName={colorName} />;
    }
    return (
      <span key={start} className={kind === "field" || kind === "text" ? undefined : classes[kind]}>
        {text}
      </span>
    );
  };
  if (!problem) {
    return <>{renderTokens(0, path.length)}</>;
  }
  return (
    <>
      {renderTokens(0, problem.start)}
      <span className={classes.problem} data-testid="path-problem">
        {path.slice(problem.start, problem.end)}
      </span>
      {renderTokens(problem.end, path.length)}
    </>
  );
}
