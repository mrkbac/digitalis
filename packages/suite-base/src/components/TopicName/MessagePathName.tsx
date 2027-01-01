// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";

import { TopicName } from "./TopicName";

const EMPTY_INDICES: ReadonlySet<number> = new Set();

type Props = {
  path: string;
  /** Code point positions to highlight as search matches, e.g. Fzf result positions. */
  indices?: ReadonlySet<number>;
  className?: string;
};

/**
 * A message path such as `/camera/front/image_raw.header.stamp` with its topic drawn as a
 * colored TopicName. Text that doesn't start with a topic (expressions, fields, partial input)
 * is shown as it is.
 */
export function MessagePathName({
  path,
  indices = EMPTY_INDICES,
  className,
}: Props): React.JSX.Element {
  const parsed = parseMessagePath(path);
  const repr = parsed?.topicNameRepr ?? "";
  if (parsed == undefined || repr === "" || !path.startsWith(repr)) {
    return (
      <span className={className}>
        <HighlightChars str={path} indices={indices} />
      </span>
    );
  }
  // A quoted topic ("/a b" or `/a b`) keeps its quotes as plain text around the colored name
  const quote = /^["`]/.exec(repr)?.[0] ?? "";
  const topic = quote ? repr.slice(1, -1) : repr;
  const restStart = Array.from(repr).length;
  return (
    <span className={className}>
      {quote && <HighlightChars str={quote} indices={indices} />}
      <TopicName
        name={topic}
        colorName={parsed.topicName}
        indices={indices}
        offset={quote.length}
      />
      {quote && <HighlightChars str={quote} indices={indices} offset={restStart - 1} />}
      <HighlightChars str={path.slice(repr.length)} indices={indices} offset={restStart} />
    </span>
  );
}
