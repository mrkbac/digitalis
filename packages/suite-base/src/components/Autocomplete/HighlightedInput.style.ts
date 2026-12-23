// SPDX-License-Identifier: MPL-2.0

import { alpha } from "@mui/material";
import { makeStyles } from "tss-react/mui";

export const useStyles = makeStyles()((theme) => ({
  // The text is drawn by the overlay; the caret and the selection stay the input's own
  input: {
    WebkitTextFillColor: "transparent",
    caretColor: theme.palette.text.primary,
    "&::selection": {
      WebkitTextFillColor: "transparent",
      backgroundColor: alpha(theme.palette.primary.main, 0.35),
    },
  },
  // Has the input's class too, for the same padding and font. It is laid out after the input, which
  // fills the row, and pulled back over it.
  overlay: {
    "&&&&": {
      boxSizing: "border-box",
      display: "block",
      flex: "none",
      width: "100%",
      height: "auto",
      marginLeft: "-100%",
      lineHeight: "1.4375em",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "pre",
      pointerEvents: "none",
      userSelect: "none",
      opacity: 1,
    },
    // While editing the input scrolls to the caret instead of ending in an ellipsis
    "input:focus + &&&&": {
      textOverflow: "clip",
    },
  },
}));
