// SPDX-License-Identifier: MPL-2.0

import { useTheme } from "@mui/material";
import { Fragment } from "react";
import { makeStyles } from "tss-react/mui";

import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import { fontWeight } from "@digitalis/theme";

import { topicSegmentColor } from "./topicSegmentColor";

const EMPTY_INDICES: ReadonlySet<number> = new Set();

const useStyles = makeStyles()((theme) => ({
  separator: {
    color: theme.palette.text.secondary,
  },
  // Matches keep the segment's color, which already has AA contrast, instead of the global
  // <mark> color, so search hits stay readable and still show which segment they are in.
  // Doubled to win over the `.root mark` rules of the app and of autocomplete lists.
  match: {
    "&&": {
      color: "inherit",
      backgroundColor: "transparent",
      fontWeight: fontWeight.strong,
      textDecoration: "underline",
    },
  },
}));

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
  /** False draws the name in the surrounding text color, e.g. for a disabled row. */
  colored?: boolean;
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
  colored = true,
  onDark = false,
  className,
}: Props): React.JSX.Element {
  const { classes } = useStyles();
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
              <span className={colored && !onDark ? classes.separator : undefined}>
                <HighlightChars
                  str="/"
                  indices={indices}
                  offset={segmentStart - 1}
                  highlightClassName={classes.match}
                />
              </span>
            )}
            {segment !== "" && (
              <span
                style={
                  colored
                    ? { color: topicSegmentColor(colorSegments[index] ?? segment, mode) }
                    : undefined
                }
              >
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
