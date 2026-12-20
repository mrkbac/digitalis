// SPDX-License-Identifier: MPL-2.0

import { useTheme } from "@mui/material";
import { Fragment } from "react";
import { makeStyles } from "tss-react/mui";

import { topicSegmentColor } from "./topicSegmentColor";

const useStyles = makeStyles()((theme) => ({
  separator: {
    color: theme.palette.text.secondary,
  },
}));

/**
 * A topic name with each segment colored by its name, so the parts topics share and the parts
 * where they differ stand out without a tree.
 */
export function TopicName({ name }: { name: string }): React.JSX.Element {
  const { classes } = useStyles();
  const mode = useTheme().palette.mode;
  const segments = name.split("/");
  return (
    <span>
      {segments.map((segment, index) => (
        // Segments repeat (e.g. two empty ones in "//"), so their place is their identity
        <Fragment key={index}>
          {index > 0 && <span className={classes.separator}>/</span>}
          {segment !== "" && (
            <span style={{ color: topicSegmentColor(segment, mode) }}>{segment}</span>
          )}
        </Fragment>
      ))}
    </span>
  );
}
