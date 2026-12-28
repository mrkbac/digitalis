// SPDX-License-Identifier: MPL-2.0

import { Fragment } from "react";

import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { useTheme } from "@digitalis/theme";

import classes from "./TopicName.module.css";
import { topicSegmentColor } from "./topicSegmentColor";

const EMPTY_INDICES: ReadonlySet<number> = new Set();

type Props = {
  name: string;
  /** Code point positions to highlight as search matches, e.g. Fzf result positions. */
  indices?: ReadonlySet<number>;
  /** Added to each index before the lookup, for when `name` is a suffix of the matched string. */
  offset?: number;
  /**
   * The decoded name to pick colors from, when `name` is an escaped spelling of it such as the
   * inside of a quoted message path topic. Segments still split on the same slashes.
   */
  colorName?: string;
  /** For a label that stays dark in both themes, e.g. over a camera image. */
  onDark?: boolean;
  className?: string;
};

/**
 * A topic name with each segment colored by its name, so the parts topics share and the parts
 * where they differ stand out without a tree.
 */
export function TopicName({
  name,
  indices = EMPTY_INDICES,
  offset = 0,
  colorName = name,
  onDark = false,
  className,
}: Props): React.JSX.Element {
  const themeMode = useTheme().palette.mode;
  const mode = onDark ? "dark" : themeMode;
  const segments = name.split("/");
  const colorSegments = colorName.split("/");
  // Code point position of each segment's first character in `name`
  let start = offset;
  return (
    <span className={className}>
      {segments.map((segment, index) => {
        const segmentStart = start + (index > 0 ? 1 : 0);
        start = segmentStart + Array.from(segment).length;
        return (
          // Segments repeat (e.g. two empty ones in "//"), so their place is their identity
          <Fragment key={index}>
            {index > 0 && (
              <span className={!onDark ? classes.separator : undefined}>
                <HighlightChars
                  str="/"
                  indices={indices}
                  offset={segmentStart - 1}
                  highlightClassName={classes.match}
                />
              </span>
            )}
            {segment !== "" && (
              <span style={{ color: topicSegmentColor(colorSegments[index] ?? segment, mode) }}>
                <HighlightChars
                  str={segment}
                  indices={indices}
                  offset={segmentStart}
                  highlightClassName={classes.match}
                />
              </span>
            )}
          </Fragment>
        );
      })}
    </span>
  );
}
