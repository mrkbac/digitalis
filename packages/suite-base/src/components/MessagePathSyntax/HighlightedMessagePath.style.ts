// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { TOPIC_SEGMENT_COLORS } from "@digitalis/suite-base/components/TopicName/topicSegmentColor";

// Only colors: anything that changes the text width would move it away from the caret
export const useStyles = makeStyles()((theme) => {
  const colors = TOPIC_SEGMENT_COLORS[theme.palette.mode];
  return {
    punctuation: { color: theme.palette.text.secondary },
    literal: { color: colors[1] },
    keyword: { color: colors[3] },
    variable: { color: colors[2] },
    modifier: { color: colors[3] },
    problem: {
      color: theme.palette.error.main,
      // Not only the color: topic names can be reddish too
      textDecoration: `underline ${theme.palette.error.main} 1px`,
      textUnderlineOffset: 3,
    },
  };
});
